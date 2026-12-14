/**
 * Director Agent - 导演 Agent
 * 节目调度、音乐控制、时间线执行
 * 支持上下文记忆和双缓冲预加载
 * 
 * 重构版本：使用模块化拆分
 */

import {
    ShowTimeline,
    TimelineBlock,
    TalkBlock,
    MusicBlock,
    MusicControlBlock,
    PlayerState
} from '@shared/types/radio-core';
import { writerAgent } from '@features/content/lib/writer-agent';
import { ttsAgent } from '@features/tts/lib/tts-agent';
import { audioMixer } from '@shared/services/audio-service/mixer';
import { globalState } from '@shared/stores/global-state';
import { radioMonitor } from '@shared/services/monitor-service';
import { getSettings } from '@shared/services/storage-service/settings';
import { saveSession } from '@shared/services/storage-service/session';
import { mailQueue } from '@features/feedback/lib/mail-queue';
import { AUDIO, SHOW, AGENT } from '@shared/utils/constants';
import { timeAnnouncementService } from '@features/time-announcement/lib/announcer';
import { recordShow } from '@features/history-tracking/lib/history-manager';
import { getRandomTrack, getMusicUrl } from '@features/music-search/lib/gd-music-service';
import { getActiveStation, setActiveStationId } from '@features/stations/lib/station-store';
import { getStation } from '@features/stations/lib/station-registry';
import { StationId } from '@features/stations/lib/station-types';
import { buildCandidatePool } from '@features/stations/lib/music-discovery';

interface StationTimelineCacheEntry {
    timeline: ShowTimeline;
    blockIndex: number;
    savedAt: number;
}

const STATION_CACHE_TTL_MS = 30 * 60 * 1000; // 30 分钟内切回从下一块继续
const SWITCH_DEBOUNCE_MS = 300;

// ================== 导入模块 ==================
import { DirectorState, createDefaultState } from './director-types';
import * as PlaybackController from './playback-controller';
import * as PreloadManager from './preload-manager';
import * as WarmupContent from './warmup-content';
import * as TalkExecutor from './talk-executor';
import * as MusicExecutor from './music-executor';

// ================== Director Agent Class ==================

export class DirectorAgent {
    // 使用共享状态对象
    private state: DirectorState = createDefaultState();

    // 后台预加载 worker
    private preloadWorkerRef: { current: ReturnType<typeof setInterval> | null } = { current: null };
    private writerAbortController: AbortController | null = null;
    private stationCache = new Map<StationId, StationTimelineCacheEntry>();
    private switchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private lastStartOptions?: Parameters<DirectorAgent['startShow']>[0];

    // ================== 公开方法 ==================

    /**
     * 启动电台节目
     */
    async startShow(options?: {
        theme?: string;
        userRequest?: string;
        onStateChange?: (state: PlayerState) => void;
        onBlockStart?: (block: TimelineBlock, index: number) => void;
        onBlockEnd?: (block: TimelineBlock) => void;
        onError?: (error: Error, block?: TimelineBlock) => void;
        onTimelineReady?: (timeline: ShowTimeline) => void;
    }): Promise<void> {
        if (this.state.isRunning) {
            console.warn('Show already running');
            return;
        }

        this.state.isRunning = true;
        this.state.currentSessionId++;
        const sessionId = this.state.currentSessionId;
        this.lastStartOptions = options;
        ttsAgent.reset();

        if (options) {
            this.state.context = {
                timeline: { id: 'init', title: 'Initializing', blocks: [], estimatedDuration: 0 },
                currentBlockIndex: 0,
                isPaused: false,
                onStateChange: options.onStateChange,
                onBlockStart: options.onBlockStart,
                onBlockEnd: options.onBlockEnd,
                onError: options.onError,
                onTimelineReady: options.onTimelineReady
            };
        }

        timeAnnouncementService.start();
        await this.runShowLoop(options?.theme, options?.userRequest, sessionId);
    }

    /**
     * GTA 风格平滑切台：300ms 防抖 + 调频白噪音 + 台级缓存恢复 + 中止旧请求
     */
    switchStation(nextId: StationId): void {
        const currentStation = getActiveStation();
        if (currentStation.id === nextId && !this.switchDebounceTimer) {
            return;
        }

        // 先保存当前台的播放进度（供 30 分钟内切回续播）
        if (this.state.context && this.state.context.timeline.blocks.length > 0) {
            this.stationCache.set(currentStation.id, {
                timeline: this.state.context.timeline,
                blockIndex: Math.min(
                    this.state.context.currentBlockIndex + 1,
                    this.state.context.timeline.blocks.length
                ),
                savedAt: Date.now(),
            });
        }

        // 立刻更新激活电台（UI 立即响应），但 LLM/音频切换防抖 300ms
        setActiveStationId(nextId);

        if (this.switchDebounceTimer) {
            clearTimeout(this.switchDebounceTimer);
        }

        this.switchDebounceTimer = setTimeout(() => {
            this.switchDebounceTimer = null;
            void this.commitStationSwitch(nextId);
        }, SWITCH_DEBOUNCE_MS);
    }

    private async commitStationSwitch(targetId: StationId): Promise<void> {
        const wasRunning = this.state.isRunning;
        if (!wasRunning) return;

        const targetStation = getStation(targetId);
        radioMonitor.log('DIRECTOR', `Switching station -> [${targetStation.frequency} ${targetStation.name}]`, 'info');

        // 1. 中止当前台所有在途请求
        this.stopShow();

        // 2. 播放 450ms 调频白噪音
        await audioMixer.playRadioStatic(450);

        // 3. 启动新台
        void this.startShow(this.lastStartOptions || {});
    }

    /**
     * 停止节目
     */
    stopShow(): void {
        this.state.isRunning = false;
        if (this.writerAbortController) {
            this.writerAbortController.abort();
            this.writerAbortController = null;
        }
        PreloadManager.stopPreloadWorker(this.preloadWorkerRef);
        audioMixer.stopAll();
        ttsAgent.abort();
        timeAnnouncementService.stop();
        this.state.context = null;
        this.state.preparedAudio.clear();
        this.state.musicDataCache.clear();
        this.state.musicCoverCache.clear();
        this.state.isPreparing.clear();
        this.state.nextTimeline = null;
        this.state.pendingCast = null;
        this.state.isPreparingNext = false;
        globalState.reset();
        radioMonitor.updateStatus('DIRECTOR', 'IDLE', 'Disconnected');
        radioMonitor.updateStatus('WRITER', 'IDLE', 'Disconnected');
        radioMonitor.updateStatus('TTS', 'IDLE', 'Disconnected');
        radioMonitor.updateStatus('MIXER', 'IDLE', 'Disconnected');
    }

    // 委托给 PlaybackController 模块
    pauseShow(): void { PlaybackController.pauseShow(this.state); }
    resumeShow(): void { PlaybackController.resumeShow(this.state); }
    skipToNext(): void { PlaybackController.skipToNext(this.state); }
    skipToPrevious(): void { PlaybackController.skipToPrevious(this.state); }
    skipToBlock(index: number): void { PlaybackController.skipToBlock(this.state, index); }
    getPlaybackInfo() { return PlaybackController.getPlaybackInfo(this.state); }

    /**
     * 获取当前状态
     */
    getState(): PlayerState {
        if (!this.state.context) {
            return {
                isPlaying: false,
                currentBlockId: null,
                musicState: {
                    isPlaying: false,
                    currentTrack: null,
                    volume: 1
                },
                voiceState: {
                    isPlaying: false,
                    currentScriptId: null
                },
                queue: {
                    pending: 0,
                    ready: 0,
                    generating: 0
                }
            };
        }

        const { timeline, currentBlockIndex } = this.state.context;
        const currentBlock = timeline.blocks[currentBlockIndex];
        const preparedCount = PreloadManager.countPreparedBlocks(this.state, currentBlockIndex, timeline.blocks.length);

        return {
            isPlaying: this.state.isRunning,
            currentBlockId: currentBlock?.id || null,
            musicState: {
                isPlaying: currentBlock?.type === 'music',
                currentTrack: currentBlock?.type === 'music' ? (currentBlock as MusicBlock).search : null,
                volume: 1
            },
            voiceState: {
                isPlaying: currentBlock?.type === 'talk',
                currentScriptId: currentBlock?.id || null
            },
            queue: {
                pending: timeline.blocks.length - currentBlockIndex - preparedCount,
                ready: preparedCount,
                generating: this.state.isPreparing.size
            }
        };
    }

    // ================== 私有方法 ==================

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * 内部主运行循环
     */
    private async runShowLoop(theme?: string, userRequest?: string, sessionId?: number): Promise<void> {
        console.log('[Director] Entering show loop... (session:', sessionId, ')');
        radioMonitor.updateStatus('DIRECTOR', 'READY', 'Ready to start loop');

        let nextTimeline: ShowTimeline | null = null;
        let nextTimelineReady = false;
        let isFirstRun = true;

        const isValidSession = () => sessionId === undefined || sessionId === this.state.currentSessionId;

        while (this.state.isRunning && isValidSession()) {
            try {
                let currentTimeline: ShowTimeline;

                if (isFirstRun) {
                    isFirstRun = false;

                    const activeStation = getActiveStation();
                    const cachedEntry = this.stationCache.get(activeStation.id);
                    const hasValidCache = Boolean(
                        cachedEntry &&
                        Date.now() - cachedEntry.savedAt < STATION_CACHE_TTL_MS &&
                        cachedEntry.blockIndex < cachedEntry.timeline.blocks.length
                    );

                    if (hasValidCache && cachedEntry) {
                        radioMonitor.log('DIRECTOR', `Resuming cached timeline for [${activeStation.id}] at block ${cachedEntry.blockIndex}`, 'info');
                        currentTimeline = cachedEntry.timeline;
                        this.stationCache.delete(activeStation.id);
                        await this.setupTimeline(currentTimeline, true);
                        if (this.state.context) {
                            this.state.context.currentBlockIndex = cachedEntry.blockIndex;
                        }
                        const preloadCount = getSettings().preloadBlockCount;
                        await this.prepareBlocks(cachedEntry.blockIndex, preloadCount);
                    } else {
                        WarmupContent.playWarmupContent(() => this.searchAndPlayIntroMusic(), activeStation);
                        const timelinePromise = this.generateMainTimeline(theme, userRequest);

                        currentTimeline = await timelinePromise;
                        await this.setupTimeline(currentTimeline, true);
                        radioMonitor.updateStatus('DIRECTOR', 'BUSY', 'Preparing audio...');

                        const preloadCount = getSettings().preloadBlockCount;
                        const preparePromise = this.prepareBlocks(0, preloadCount);

                        await PreloadManager.waitForFirstBlockReady(
                            this.state, currentTimeline, 15000, (ms) => this.delay(ms)
                        );

                        await audioMixer.fadeMusic(0, 1500);
                        audioMixer.stopAll();
                        audioMixer.setMusicVolume(AUDIO.MUSIC_DEFAULT_VOLUME);
                        await this.delay(300);

                        preparePromise.catch(err => {
                            radioMonitor.log('DIRECTOR', `Background prepare warning: ${err}`, 'warn');
                        });
                    }
                } else if (nextTimeline && nextTimelineReady) {
                    radioMonitor.log('DIRECTOR', 'Using pre-generated timeline', 'info');
                    currentTimeline = nextTimeline;
                    nextTimeline = null;
                    nextTimelineReady = false;

                    // 确保当前音频完全停止
                    audioMixer.stopAll();
                    await this.delay(200);

                    // 仅清理旧节目的 TTS 缓存，保留新节目已预加载的音频
                    this.pruneAudioExcept(currentTimeline);
                    radioMonitor.log('DIRECTOR', 'Pruned old TTS cache, keeping preloaded audio for new program', 'trace');

                    radioMonitor.log('DIRECTOR', 'Playing transition music...', 'info');
                    await WarmupContent.playTransitionMusic((ms) => this.delay(ms));
                    await this.delay(800);  // 增加缓冲时间

                    await this.setupTimeline(currentTimeline, true);
                    radioMonitor.updateStatus('DIRECTOR', 'BUSY', 'Preparing audio...');
                    const preloadCount = getSettings().preloadBlockCount;
                    await this.prepareBlocks(0, preloadCount);
                } else {
                    radioMonitor.log('DIRECTOR', 'Waiting for timeline generation...', 'warn');
                    await audioMixer.fadeMusic(0, 1000);
                    audioMixer.stopMusic();
                    audioMixer.setMusicVolume(AUDIO.MUSIC_DEFAULT_VOLUME);

                    const pendingMail = mailQueue.getNext();
                    currentTimeline = await this.generateMainTimeline(undefined, pendingMail?.content);

                    // 仅清理旧节目缓存
                    this.pruneAudioExcept(currentTimeline);

                    await this.setupTimeline(currentTimeline, true);
                    radioMonitor.updateStatus('DIRECTOR', 'BUSY', 'Preparing audio...');
                    const preloadCount = getSettings().preloadBlockCount;
                    await this.prepareBlocks(0, preloadCount);
                }

                // 启动后台预加载
                this.startPreloadWorker();

                const executePromise = this.executeTimeline(sessionId);

                // 并行准备下一期（带异常保护，避免 unhandled rejection）
                (async () => {
                    try {
                        const halfwayDelay = Math.max(AGENT.HALFWAY_DELAY_MIN_MS, (currentTimeline.blocks.length * 3000) / 2);
                        await this.delay(halfwayDelay);

                        if (!this.state.isRunning || !isValidSession()) return;

                        radioMonitor.log('DIRECTOR', 'Pre-generating next timeline...', 'info');
                        const pendingMail = mailQueue.getNext();
                        nextTimeline = await this.generateMainTimeline(undefined, pendingMail?.content);

                        if (!this.state.isRunning || !isValidSession() || !nextTimeline) return;

                        await this.setupTimeline(nextTimeline, false);
                        const halfBlocks = Math.ceil(nextTimeline.blocks.length / 2);
                        await this.prepareBlocksForTimeline(nextTimeline, 0, halfBlocks);

                        nextTimelineReady = true;
                        radioMonitor.log('DIRECTOR', 'Next timeline ready', 'info');
                    } catch (err) {
                        radioMonitor.log('DIRECTOR', `Background next-timeline pre-generation failed: ${err}`, 'warn');
                    }
                })();

                await executePromise;
                this.cleanupOldCaches([currentTimeline, nextTimeline]);

            } catch (error) {
                console.error('[Director] Loop error:', error);
                radioMonitor.updateStatus('DIRECTOR', 'ERROR', String(error));
                this.state.context?.onError?.(error as Error);
                await this.delay(5000);
            }
        }

        radioMonitor.updateStatus('DIRECTOR', 'IDLE', 'Show ended');
        console.log('[Director] Show loop ended.');
    }

    private async generateMainTimeline(theme?: string, userRequest?: string): Promise<ShowTimeline> {
        const duration = SHOW.MAIN_DURATION;
        const station = getActiveStation();
        console.log(`[Director] Generating new timeline for [${station.id}] (${duration}s)...`);
        radioMonitor.updateStatus('DIRECTOR', 'BUSY', `[${station.frequency}] Generating timeline...`);

        if (this.writerAbortController) {
            this.writerAbortController.abort();
        }
        const controller = new AbortController();
        this.writerAbortController = controller;

        return writerAgent.generateTimeline(duration, theme, userRequest, undefined, {
            station,
            signal: controller.signal,
        });
    }

    private async setupTimeline(timeline: ShowTimeline, broadcast: boolean = true): Promise<void> {
        console.log('[Director] New timeline generated:', timeline.id, 'with', timeline.blocks.length, 'blocks');

        const generatedCast = writerAgent.getCurrentCast();

        if (!broadcast) {
            // 后台预生成：暂存演员阵容，避免覆盖当前正在播放节目的音色
            if (generatedCast) {
                this.state.pendingCast = generatedCast;
            }
            return;
        }

        radioMonitor.emitTimeline(timeline);

        // 正式切换：优先应用暂存的阵容
        const castToApply = this.state.pendingCast || generatedCast;
        this.state.pendingCast = null;
        if (castToApply) {
            ttsAgent.setActiveCast(castToApply);
        }

        if (this.state.context) {
            this.state.context.timeline = timeline;
            this.state.context.currentBlockIndex = 0;
            this.state.context.onTimelineReady?.(timeline);
        } else {
            this.state.context = {
                timeline,
                currentBlockIndex: 0,
                isPaused: false,
            };
        }
    }

    /**
     * 仅清理不属于指定时间线的预加载音频，避免误清下一期已准备好的 TTS 缓存
     */
    private pruneAudioExcept(keepTimeline: ShowTimeline): void {
        const keepPrefixes = keepTimeline.blocks
            .filter(b => b.type === 'talk')
            .map(b => `${b.id}-`);

        for (const key of this.state.preparedAudio.keys()) {
            const shouldKeep = keepPrefixes.some(prefix => key.startsWith(prefix));
            if (!shouldKeep) {
                this.state.preparedAudio.delete(key);
            }
        }
    }

    private async searchAndPlayIntroMusic(): Promise<string | null> {
        const station = getActiveStation();
        if (station.category !== 'music') {
            return null;
        }

        let keyword = 'lofi chill';
        if (station.musicProfile) {
            const candidates = buildCandidatePool(station, undefined, { count: 3 });
            if (candidates.length > 0) {
                keyword = candidates[0].artist;
            }
        } else {
            const hour = new Date().getHours();
            if (hour >= 6 && hour < 9) {
                keyword = 'morning upbeat positive';
            } else if (hour >= 9 && hour < 18) {
                keyword = 'work focus ambient';
            } else if (hour >= 18 && hour < 21) {
                keyword = 'evening jazz relaxing';
            } else {
                keyword = 'night lofi sleep';
            }
        }

        try {
            const track = await getRandomTrack(keyword);
            if (!track) return null;
            const url = await getMusicUrl(track.id, 320, track.source);
            if (!url) return null;
            // 模拟直播切入：随机从 15~45 秒处淡入（若音频源不支持 seek 会自动降级从头淡入）
            const startOffsetSec = 15 + Math.floor(Math.random() * 30);
            const result = await audioMixer.playMusic(url, { fadeIn: 1000, startOffsetSec });
            return result.success ? keyword : null;
        } catch {
            return null;
        }
    }

    private startPreloadWorker(): void {
        PreloadManager.startPreloadWorker(
            this.state,
            (block) => this.prepareBlockAsync(block),
            this.preloadWorkerRef
        );
    }

    private async prepareBlocks(startIndex: number, count: number): Promise<void> {
        if (!this.state.context) return;

        const { timeline } = this.state.context;
        const endIndex = Math.min(startIndex + count, timeline.blocks.length);
        const preparePromises: Promise<void>[] = [];

        for (let i = startIndex; i < endIndex; i++) {
            const block = timeline.blocks[i];
            if (block.type === 'talk') {
                preparePromises.push(TalkExecutor.prepareTalkBlock(this.state, block));
            } else if (block.type === 'music') {
                preparePromises.push(MusicExecutor.prepareMusicBlock(this.state, block as MusicBlock, (ms) => this.delay(ms)));
            }
        }

        await Promise.all(preparePromises);
    }

    private async prepareBlocksForTimeline(timeline: ShowTimeline, startIndex: number, count: number): Promise<void> {
        const endIndex = Math.min(startIndex + count, timeline.blocks.length);
        const preparePromises: Promise<void>[] = [];

        for (let i = startIndex; i < endIndex; i++) {
            const block = timeline.blocks[i];
            if (block.type === 'talk') {
                preparePromises.push(TalkExecutor.prepareTalkBlock(this.state, block));
            } else if (block.type === 'music') {
                preparePromises.push(MusicExecutor.prepareMusicBlock(this.state, block as MusicBlock, (ms) => this.delay(ms)));
            }
        }

        await Promise.all(preparePromises);
    }

    private async prepareBlockAsync(block: TimelineBlock): Promise<void> {
        try {
            if (block.type === 'talk') {
                await TalkExecutor.prepareTalkBlock(this.state, block as TalkBlock);
            } else if (block.type === 'music') {
                await MusicExecutor.prepareMusicBlock(this.state, block as MusicBlock, (ms) => this.delay(ms));
            }
        } catch (error) {
            console.error(`[Preloader] Failed to prepare block ${block.id}:`, error);
        }
    }

    private cleanupOldCaches(activeTimelines: Array<ShowTimeline | null | undefined>): void {
        const activeSearches = new Set<string>();

        for (const timeline of activeTimelines) {
            if (!timeline) continue;
            for (const block of timeline.blocks) {
                if (block.type === 'music') {
                    activeSearches.add((block as MusicBlock).search);
                }
            }
        }

        for (const key of this.state.musicDataCache.keys()) {
            if (!activeSearches.has(key)) {
                this.state.musicDataCache.delete(key);
            }
        }

        for (const key of this.state.musicUrlCache.keys()) {
            if (!activeSearches.has(key)) {
                this.state.musicUrlCache.delete(key);
            }
        }

        for (const key of this.state.musicCoverCache.keys()) {
            if (!activeSearches.has(key)) {
                this.state.musicCoverCache.delete(key);
            }
        }

        for (const key of this.state.musicCache.keys()) {
            if (!activeSearches.has(key)) {
                this.state.musicCache.delete(key);
            }
        }
    }

    private async executeTimeline(sessionId?: number): Promise<void> {
        if (!this.state.context) return;

        const { timeline } = this.state.context;
        const isValidSession = () => sessionId === undefined || sessionId === this.state.currentSessionId;

        while (this.state.isRunning && isValidSession() && this.state.context.currentBlockIndex < timeline.blocks.length) {
            if (this.state.skipRequested) {
                this.state.skipRequested = false;
                if (this.state.targetBlockIndex >= 0 && this.state.targetBlockIndex < timeline.blocks.length) {
                    this.state.context.currentBlockIndex = this.state.targetBlockIndex;
                    this.state.targetBlockIndex = -1;
                    console.log('[Director] Jumped to block:', this.state.context.currentBlockIndex);
                    const preloadCount = getSettings().preloadBlockCount;
                    await this.prepareBlocks(this.state.context.currentBlockIndex, preloadCount);
                }
            }

            while (this.state.context.isPaused && this.state.isRunning && !this.state.skipRequested) {
                await this.delay(100);
            }

            if (!this.state.isRunning) break;
            if (this.state.skipRequested) continue;
            if (!this.state.context) break;

            const block = timeline.blocks[this.state.context.currentBlockIndex];

            if (!PreloadManager.isBlockPrepared(this.state, block)) {
                radioMonitor.log('DIRECTOR', `Block ${this.state.context.currentBlockIndex} not ready, waiting...`, 'warn');

                const maxWait = 10000;
                const startWait = Date.now();

                while (
                    this.state.isRunning &&
                    isValidSession() &&
                    !PreloadManager.isBlockPrepared(this.state, block) &&
                    Date.now() - startWait < maxWait
                ) {
                    await this.delay(150);
                    if (this.state.skipRequested) {
                        break;
                    }
                }

                if (!this.state.isRunning || !isValidSession()) {
                    break;
                }

                if (!PreloadManager.isBlockPrepared(this.state, block)) {
                    radioMonitor.log('DIRECTOR', `Block ${this.state.context.currentBlockIndex} timeout, skipping`, 'error');
                    if (!this.state.skipRequested) {
                        this.state.context.currentBlockIndex++;
                    }
                    continue;
                }
            }

            this.state.context.onBlockStart?.(block, this.state.context.currentBlockIndex);
            radioMonitor.emitScript(block.type === 'talk' ? 'host1' : 'system', `Playing: ${block.type}`, block.id);

            try {
                await this.executeBlock(block);

                if (!this.state.skipRequested && this.state.context) {
                    this.state.context.onBlockEnd?.(block);
                }
            } catch (error) {
                if ((error as Error).name === 'AbortError') {
                    console.log('[Director] Request aborted');
                    break;
                }
                console.error('Block execution error:', error);
                if (this.state.context) {
                    this.state.context.onError?.(error as Error, block);
                }
            }

            if (!this.state.context) break;

            if (!this.state.skipRequested) {
                this.state.context.currentBlockIndex++;

                saveSession({
                    id: timeline.id,
                    timeline: timeline,
                    currentBlockIndex: this.state.context.currentBlockIndex,
                    playbackPosition: 0
                });
            }
        }

        if (this.state.context && this.state.context.currentBlockIndex >= timeline.blocks.length) {
            const showType = writerAgent.getCurrentCast()?.showType || 'talk';
            recordShow(timeline.title || 'Untitled', showType, []);
            radioMonitor.log('DIRECTOR', `Show completed: ${timeline.title}`, 'info');
        }
    }

    private async executeBlock(block: TimelineBlock): Promise<void> {
        switch (block.type) {
            case 'talk':
                await TalkExecutor.executeTalkBlock(this.state, block as TalkBlock, (ms) => this.delay(ms));
                break;
            case 'music':
                await MusicExecutor.executeMusicBlock(this.state, block as MusicBlock, (ms) => this.delay(ms));
                break;
            case 'music_control':
                await MusicExecutor.executeMusicControlBlock(block as MusicControlBlock, (ms) => this.delay(ms));
                break;
            case 'silence':
                await this.delay(block.duration);
                break;
        }
    }
}

// 单例导出
export const directorAgent = new DirectorAgent();
