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
import { audioFormat } from '@features/music-search/lib/music-provider';
import { writerAgent } from '@features/content/lib/writer-agent';
import { ttsAgent } from '@features/tts/lib/tts-agent';
import { audioMixer } from '@shared/services/audio-service/mixer';
import { globalState } from '@shared/stores/global-state';
import { radioMonitor } from '@shared/services/monitor-service';
import { getSettings } from '@shared/services/storage-service/settings';
import { saveSession } from '@shared/services/storage-service/session';
import { mailQueue } from '@features/feedback/lib/mail-queue';
import { AUDIO } from '@shared/utils/constants';
import { timeAnnouncementService } from '@features/time-announcement/lib/announcer';
import { recordShow } from '@features/history-tracking/lib/history-manager';
import { getActiveStation, setActiveStationId } from '@features/stations/lib/station-store';
import { getStation } from '@features/stations/lib/station-registry';
import { StationId } from '@features/stations/lib/station-types';

interface StationTimelineCacheEntry {
    timeline: ShowTimeline;
    blockIndex: number;
    savedAt: number;
}

const STATION_CACHE_TTL_MS = 30 * 60 * 1000; // 30 分钟内切回从下一块继续
const SWITCH_DEBOUNCE_MS = 300;

// ================== 导入模块 ==================
import { DirectorState, cancelMusicRequests, createDefaultState, musicBlockKey } from './director-types';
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
        if (this.state.context?.timeline.metadata?.stationId === currentStation.id && this.state.context.timeline.blocks.length > 0) {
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
        cancelMusicRequests(this.state);
        this.state.musicCache.clear();
        this.state.musicReadyUntil.clear();
        this.state.isPreparing.clear();
        this.state.skipRequested = false;
        this.state.targetBlockIndex = -1;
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
        const active = () => this.state.isRunning && sessionId === this.state.currentSessionId;
        let upcoming: Promise<ShowTimeline | undefined> | undefined;
        let first = true;
        while (active()) {
            try {
                const station = getActiveStation();
                const cached = first ? this.stationCache.get(station.id) : undefined;
                this.stationCache.delete(station.id);
                let index = 0;
                let timeline = await upcoming;
                upcoming = undefined;
                if (!active()) return;
                if (cached && Date.now() - cached.savedAt < STATION_CACHE_TTL_MS && cached.blockIndex < cached.timeline.blocks.length) {
                    timeline = cached.timeline;
                    index = cached.blockIndex;
                }

                let writing: Promise<void> | undefined;
                const warmup = first && !timeline;
                if (!timeline) {
                    const warming = () => warmup && active() && !this.state.context?.timeline.blocks.length;
                    if (warmup) void WarmupContent.playWarmupContent(station, warming);
                    // 首段交稿后即可播出；同一期的后续段落只追加，不把播放头移回开头。
                    let publish!: (value: ShowTimeline) => void;
                    const opening = new Promise<ShowTimeline>(resolve => { publish = resolve; });
                    const complete = this.generateMainTimeline(first ? theme : undefined,
                        (first && userRequest) || mailQueue.getNext()?.content, partial => {
                            if (!active()) return;
                            publish(partial);
                            if (this.state.context?.timeline === partial) radioMonitor.emitTimeline(partial);
                        }, warmup ? (url, source) => {
                            if (warming()) void audioMixer.playMusic(url, { fadeIn: 1000, startOffsetSec: 20, html5: true, format: audioFormat(url, source) });
                        } : undefined);
                    timeline = await Promise.race([opening, complete]);
                    writing = complete.then(() => { writing = undefined; }, error => {
                        writing = undefined;
                        if (active()) radioMonitor.log('DIRECTOR', '续写中断 ' + error, 'warn');
                    });
                }
                if (!active()) return;
                first = false;
                this.pruneAudioExcept(timeline);
                this.cleanupOldCaches([timeline]);
                this.setupTimeline(timeline, index);

                const preload = getSettings().preloadBlockCount;
                void this.prepareBlocks(index, preload);
                if (warmup) {
                    await PreloadManager.waitForFirstBlockReady(this.state, timeline, 15000, ms => this.delay(ms));
                    if (!active()) return;
                    await audioMixer.fadeMusic(0, 1000);
                    if (!active()) return;
                    audioMixer.stopAll();
                    audioMixer.setMusicVolume(AUDIO.MUSIC_DEFAULT_VOLUME);
                }

                this.startPreloadWorker();
                const current = timeline;
                await this.executeTimeline(sessionId, () => writing, () => {
                    if (upcoming || writing || !active()) return;
                    // 按实际进度预生成一次。下一期的发音人和音频 ID 已固定在自己的台本里。
                    upcoming = this.generateMainTimeline(undefined, mailQueue.getNext()?.content)
                        .then(async next => {
                            if (!active()) return;
                            await this.prepareBlocksForTimeline(next, 0, preload);
                            return next;
                        }).catch(error => {
                            if (active()) radioMonitor.log('DIRECTOR', '预生成失败 ' + error, 'warn');
                            return undefined;
                        });
                    radioMonitor.log('DIRECTOR', 'Preparing next show after ' + current.title, 'info');
                });
            } catch (error) {
                if (!active()) return;
                radioMonitor.updateStatus('DIRECTOR', 'ERROR', String(error));
                this.state.context?.onError?.(error as Error);
                await this.delay(5000);
            }
        }
    }

    private async generateMainTimeline(
        theme?: string, userRequest?: string, onProgress?: (timeline: ShowTimeline) => void,
        onPreview?: (url: string, source: string) => void,
    ): Promise<ShowTimeline> {
        const station = getActiveStation();
        radioMonitor.updateStatus('DIRECTOR', 'BUSY', station.frequency + ' · 正在编排节目');
        this.writerAbortController?.abort();
        const controller = new AbortController();
        this.writerAbortController = controller;
        return writerAgent.generateTimeline(undefined, theme, userRequest, undefined, {
            station, signal: controller.signal, onProgress, onPreview, previous: this.state.context?.timeline,
        });
    }

    private setupTimeline(timeline: ShowTimeline, index: number): void {
        const cast = timeline.metadata?.cast;
        if (cast) ttsAgent.setActiveCast(cast);
        if (!index) {
            recordShow(timeline.title || 'Untitled', cast?.showType || 'talk',
                cast?.members.map(m => m.roleName), timeline.metadata?.stationId, timeline.metadata?.angle);
        }
        this.state.context = {
            ...this.state.context, timeline, currentBlockIndex: index,
            isPaused: this.state.context?.isPaused ?? false,
        };
        radioMonitor.emitTimeline(timeline);
        this.state.context.onTimelineReady?.(timeline);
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

    private startPreloadWorker(): void {
        PreloadManager.startPreloadWorker(
            this.state,
            (block) => this.prepareBlockAsync(block),
            this.preloadWorkerRef
        );
    }

    private async prepareBlocks(startIndex: number, count: number): Promise<void> {
        if (!this.state.context) return;

        await this.prepareBlocksForTimeline(this.state.context.timeline, startIndex, count);
    }

    private async prepareBlocksForTimeline(timeline: ShowTimeline, startIndex: number, count: number): Promise<void> {
        await Promise.all(timeline.blocks.slice(startIndex, startIndex + count).map(async block => {
            if (this.state.isPreparing.has(block.id) || PreloadManager.isBlockPrepared(this.state, block)) return;
            this.state.isPreparing.add(block.id);
            try {
                await this.prepareBlockAsync(block);
            } finally {
                this.state.isPreparing.delete(block.id);
            }
        }));
    }

    private async prepareBlockAsync(block: TimelineBlock): Promise<void> {
        try {
            if (block.type === 'talk') {
                await TalkExecutor.prepareTalkBlock(this.state, block as TalkBlock);
            } else if (block.type === 'music') {
                await MusicExecutor.prepareMusicBlock(this.state, block);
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
                    activeSearches.add(musicBlockKey(block));
                }
            }
        }

        for (const cache of [this.state.musicReadyUntil, this.state.musicCache]) {
            for (const key of cache.keys()) {
                if (!activeSearches.has(key)) cache.delete(key);
            }
        }
    }

    private async executeTimeline(
        sessionId: number | undefined, pending: () => Promise<void> | undefined, onHalfway: () => void,
    ): Promise<void> {
        if (!this.state.context) return;

        const { timeline } = this.state.context;
        const isValidSession = () => sessionId === undefined || sessionId === this.state.currentSessionId;

        while (this.state.isRunning && isValidSession() && this.state.context?.timeline === timeline) {
            if (this.state.context.currentBlockIndex >= timeline.blocks.length) {
                const more = pending();
                if (!more) break;
                await more;
                continue;
            }
            if (this.state.context.currentBlockIndex >= Math.ceil(timeline.blocks.length / 2)) onHalfway();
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

            while (this.state.context?.isPaused && this.state.isRunning && isValidSession() && !this.state.skipRequested) {
                await this.delay(100);
            }

            if (!this.state.isRunning || !isValidSession()) break;
            if (this.state.skipRequested) continue;
            if (!isValidSession() || !this.state.context) break;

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

                if (this.state.skipRequested) continue;
                // 预载超时仍可由执行器补合成缺句、直播已确认的曲目。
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

            if (!isValidSession() || !this.state.context) break;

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

        if (this.state.context?.timeline === timeline && this.state.context.currentBlockIndex >= timeline.blocks.length) {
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
