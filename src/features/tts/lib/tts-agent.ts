/**
 * TTS Agent - 语音合成代理
 * 管理语音生成队列，自动重试失败请求
 */

import { getSettings } from '@shared/services/storage-service/settings';
import {
    TTSRequest,
    TTSResult,
    VOICE_PROFILES,
    SpeakerId,
    MoodType
} from '@shared/types/radio-core';
import { radioMonitor } from '@shared/services/monitor-service';
import { LruCache } from '@shared/utils/lru-cache';

// ================== 导入模块 ==================
import { buildStylePrompt, isStandardSpeaker } from './style-prompt-builder';
import * as GeminiTts from './gemini-tts';
import * as MicrosoftTts from './microsoft-tts';
import * as OpenAiTts from './openai-tts';
import * as FishTts from './fish-tts';
import * as AzureTts from './azure-tts';
import * as Chirp3Tts from './chirp3-tts';
import { Cast } from '@features/content/lib/cast-system';

// ================== Constants ==================

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;
const MAX_CONCURRENT = 5;
const TTS_CACHE_MAX = 30;

// ================== Re-export buildStylePrompt ==================
export { buildStylePrompt } from './style-prompt-builder';

function createAbortError(): Error {
    const err = new Error('Request aborted');
    err.name = 'AbortError';
    return err;
}

// ================== TTS Agent Class ==================

export class TTSAgent {
    private cache: LruCache<string, ArrayBuffer>;
    private activeCast: Cast | null = null;
    private activeRequests = 0;
    private waitingQueue: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
    private controllers = new Set<AbortController>();
    private isAborted = false;

    constructor(cacheLimit: number = TTS_CACHE_MAX) {
        this.cache = new LruCache<string, ArrayBuffer>(cacheLimit);
    }

    // ================== Context for modules ==================
    private ttsContext: GeminiTts.GeminiTtsContext
        & MicrosoftTts.MicrosoftTtsContext
        & OpenAiTts.OpenAiTtsContext
        & FishTts.FishTtsContext
        & AzureTts.AzureTtsContext
        & Chirp3Tts.Chirp3TtsContext = {
        createController: () => {
            const controller = new AbortController();
            if (this.isAborted) {
                controller.abort();
            } else {
                this.controllers.add(controller);
            }
            return controller;
        },
        releaseController: (controller) => {
            this.controllers.delete(controller);
        }
    };

    // ================== Concurrency Control ==================

    private async acquireSlot(): Promise<void> {
        if (this.isAborted) {
            throw createAbortError();
        }
        if (this.activeRequests < MAX_CONCURRENT) {
            this.activeRequests++;
            return;
        }
        await new Promise<void>((resolve, reject) => {
            this.waitingQueue.push({ resolve, reject });
        });
        if (this.isAborted) {
            throw createAbortError();
        }
        this.activeRequests++;
    }

    private releaseSlot(): void {
        if (this.activeRequests > 0) {
            this.activeRequests--;
        }
        if (!this.isAborted && this.waitingQueue.length > 0 && this.activeRequests < MAX_CONCURRENT) {
            const next = this.waitingQueue.shift();
            next?.resolve();
        }
    }

    // ================== Cast Management ==================

    setActiveCast(cast: Cast): void {
        this.activeCast = cast;
        radioMonitor.log('TTS', `Active cast set: ${cast.members.map(m => m.roleName).join(', ')}`, 'info');
    }

    // ================== Abort Control ==================

    abort(): void {
        this.isAborted = true;

        // 1. 中止所有在途请求
        for (const controller of this.controllers) {
            controller.abort();
        }
        this.controllers.clear();

        // 2. 唤醒所有排队等待槽位的调用方，防止永久挂起
        const abortError = createAbortError();
        const waiters = this.waitingQueue;
        this.waitingQueue = [];
        for (const waiter of waiters) {
            waiter.reject(abortError);
        }

        radioMonitor.log('TTS', 'All TTS requests aborted', 'warn');
    }

    reset(): void {
        this.isAborted = false;
        this.controllers.clear();
        radioMonitor.log('TTS', 'TTS Agent reset', 'info');
    }

    // ================== Voice Resolution ==================

    private getVoiceForSpeaker(speaker: SpeakerId | string): { voiceName: string; description: string; roleName?: string } {
        // 1. 优先从当前演员阵容获取
        if (this.activeCast) {
            const member = this.activeCast.members.find(m => m.roleId === speaker);
            if (member) {
                return {
                    voiceName: member.voiceName,
                    description: `${member.roleName} (${member.personality})`,
                    roleName: member.roleName,
                };
            }
        }

        // 2. 如果是标准角色，使用预设
        if (isStandardSpeaker(speaker)) {
            const profile = VOICE_PROFILES[speaker];
            if (profile) {
                return {
                    voiceName: profile.voiceName,
                    description: profile.description
                };
            }
        }

        // 3. 默认音色
        return {
            voiceName: 'Aoede',
            description: 'Default voice'
        };
    }

    // ================== Main API ==================

    async addToQueue(request: TTSRequest): Promise<TTSResult> {
        // 检查缓存
        const cacheKey = this.getCacheKey(request);
        const cached = this.cache.get(cacheKey);
        if (cached) {
            return {
                id: request.id,
                success: true,
                audioData: cached
            };
        }

        return this.processRequest(request);
    }

    async generateSpeech(
        text: string,
        speaker: SpeakerId | string,
        options?: {
            mood?: MoodType;
            customStyle?: string;
            priority?: number;
            voiceName?: string;
            roleName?: string;
        }
    ): Promise<TTSResult> {
        const speakerVoiceInfo = this.getVoiceForSpeaker(speaker);
        const voiceName = options?.voiceName || speakerVoiceInfo.voiceName;
        const roleName = options?.roleName || speakerVoiceInfo.roleName;

        const speakerId = isStandardSpeaker(speaker) ? speaker : 'host1';
        const stylePrompt = buildStylePrompt(speakerId, options?.mood, options?.customStyle);

        const request: TTSRequest = {
            id: `tts-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            text,
            voiceName,
            speaker,
            roleName,
            stylePrompt,
            priority: options?.priority || 5
        };

        radioMonitor.updateStatus('TTS', 'BUSY', `Generating: ${text.slice(0, 20)}...`);
        return this.addToQueue(request);
    }

    // ================== Batched Speech ==================

    async generateBatchedSpeech(
        scripts: Array<{
            speaker: string;
            roleName?: string;
            text: string;
            voiceName?: string;
            voiceStyle?: string;
            mood?: MoodType;
            pause?: number;
        }>
    ): Promise<TTSResult> {
        if (scripts.length === 0) {
            return { id: 'empty', success: false, error: 'No scripts provided' };
        }

        const settings = getSettings();
        if (settings.ttsProvider !== 'gemini' && settings.ttsProvider !== 'azure') {
            return { id: 'batch-unsupported', success: false, error: 'Batched speech only supports Gemini and Azure' };
        }

        // 建立说话者到音色的映射
        const speakerMap = new Map<string, string>();
        const enrichedScripts = scripts.map(script => {
            const speakerInfo = this.getVoiceForSpeaker(script.speaker);
            const resolvedVoiceName = script.voiceName || speakerInfo.voiceName;
            if (!speakerMap.has(script.speaker)) {
                speakerMap.set(script.speaker, resolvedVoiceName);
            }
            return {
                ...script,
                voiceName: resolvedVoiceName,
                roleName: script.roleName || speakerInfo.roleName,
            };
        });

        const uniqueSpeakers = speakerMap.size;
        radioMonitor.log('TTS', `Batched TTS (${settings.ttsProvider}): ${scripts.length} lines, ${uniqueSpeakers} speaker(s)`, 'info');

        let acquired = false;
        try {
            await this.acquireSlot();
            acquired = true;

            let audioData: ArrayBuffer;
            if (settings.ttsProvider === 'azure') {
                audioData = await this.executeAzureBatchWithRetry(enrichedScripts);
            } else if (uniqueSpeakers === 1) {
                audioData = await GeminiTts.callGeminiSingleSpeakerBatchApi(enrichedScripts, speakerMap, this.ttsContext);
            } else {
                audioData = await GeminiTts.callGeminiMultiSpeakerBatchApi(enrichedScripts, speakerMap, this.ttsContext);
            }

            radioMonitor.updateStatus('TTS', 'READY', 'Batched TTS complete');
            return {
                id: `batch-${Date.now()}`,
                success: true,
                audioData
            };
        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                return { id: `batch-abort-${Date.now()}`, success: false, error: 'Request aborted' };
            }
            radioMonitor.log('TTS', `Batched TTS error: ${error}`, 'error');
            return {
                id: `batch-error-${Date.now()}`,
                success: false,
                error: String(error)
            };
        } finally {
            if (acquired) {
                this.releaseSlot();
            }
        }
    }

    private async executeAzureBatchWithRetry(
        scripts: AzureTts.AzureBatchScriptItem[]
    ): Promise<ArrayBuffer> {
        let lastError: Error | null = null;
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
            if (this.isAborted) {
                throw createAbortError();
            }
            try {
                return await AzureTts.callAzureBatchTTSApi(scripts, this.ttsContext);
            } catch (error) {
                lastError = error as Error;
                if (lastError.name === 'AbortError' || this.isAborted) {
                    throw lastError;
                }
                const isRateLimited = lastError.message.includes('429');
                const isAuthError = lastError.message.includes('401') || lastError.message.includes('403');
                if (isAuthError || attempt >= MAX_RETRIES - 1) {
                    throw lastError;
                }
                const delayMs = isRateLimited
                    ? Math.max(RETRY_DELAY_MS * (attempt + 1), 3500)
                    : RETRY_DELAY_MS * (attempt + 1);
                radioMonitor.log('TTS', `Azure batch attempt ${attempt + 1} failed, retrying in ${delayMs}ms: ${lastError.message}`, 'warn');
                await this.delay(delayMs);
            }
        }
        throw lastError || new Error('Azure batch TTS failed');
    }

    // ================== Request Processing ==================

    private async processRequest(request: TTSRequest): Promise<TTSResult> {
        if (this.isAborted) {
            return { id: request.id, success: false, error: 'Request aborted' };
        }

        try {
            await this.acquireSlot();
        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                return { id: request.id, success: false, error: 'Request aborted' };
            }
            throw error;
        }

        let lastError: Error | null = null;
        try {
            for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
                if (this.isAborted) {
                    return { id: request.id, success: false, error: 'Request aborted' };
                }

                try {
                    radioMonitor.updateStatus('TTS', 'BUSY', `Attempt ${attempt + 1}: ${request.text.slice(0, 20)}...`);
                    const audioData = await this.callTTSApi(request);

                    // 缓存结果（LRU）
                    const cacheKey = this.getCacheKey(request);
                    this.cache.set(cacheKey, audioData);

                    radioMonitor.updateStatus('TTS', 'READY', 'Generation complete');

                    return {
                        id: request.id,
                        success: true,
                        audioData
                    };
                } catch (error) {
                    lastError = error as Error;
                    if ((error as Error).name === 'AbortError' || this.isAborted) {
                        return { id: request.id, success: false, error: 'Request aborted' };
                    }
                    radioMonitor.log('TTS', `Attempt ${attempt + 1} failed: ${error}`, 'warn');
                    if (attempt < MAX_RETRIES - 1) {
                        const isRateLimited = lastError.message.includes('429');
                        const backoffMs = isRateLimited
                            ? Math.max(RETRY_DELAY_MS * (attempt + 1), 3500)
                            : RETRY_DELAY_MS * (attempt + 1);
                        await this.delay(backoffMs);
                    }
                }
            }

            radioMonitor.updateStatus('TTS', 'ERROR', `Failed after ${MAX_RETRIES} attempts`);
            return {
                id: request.id,
                success: false,
                error: lastError?.message || 'Max retries exceeded'
            };
        } finally {
            this.releaseSlot();
        }
    }

    private async callTTSApi(request: TTSRequest): Promise<ArrayBuffer> {
        const settings = getSettings();

        if (settings.ttsProvider === 'azure') {
            return AzureTts.callAzureTTSApi(request, this.ttsContext);
        }

        if (settings.ttsProvider === 'chirp3') {
            return Chirp3Tts.callChirp3TTSApi(request, this.ttsContext);
        }

        if (settings.ttsProvider === 'fish') {
            return FishTts.callFishTTSApi(request.text, request.voiceName, this.ttsContext);
        }

        if (settings.ttsProvider === 'openai') {
            return OpenAiTts.callOpenAiTTSApi(request.text, request.voiceName, this.ttsContext);
        }

        if (settings.ttsProvider === 'microsoft') {
            try {
                return await MicrosoftTts.callMicrosoftTTSApi(request.text, request.voiceName, this.ttsContext);
            } catch (error) {
                const err = error as Error;
                // 若是鉴权错误且已配置 Gemini Key，自动降级到 Gemini TTS
                const canFallbackToGemini = Boolean(settings.ttsApiKey || settings.apiKey);
                const isAuthOrConfigErr = err.message.includes('401') || err.message.includes('403');
                if (err.name !== 'AbortError' && isAuthOrConfigErr && canFallbackToGemini) {
                    radioMonitor.log('TTS', `Microsoft TTS failed (${err.message}), falling back to Gemini TTS`, 'warn');
                    return GeminiTts.callGeminiTTSApi(request, this.ttsContext);
                }
                throw error;
            }
        }

        return GeminiTts.callGeminiTTSApi(request, this.ttsContext);
    }

    // ================== Utilities ==================

    private getCacheKey(request: TTSRequest): string {
        const settings = getSettings();
        const provider = settings.ttsProvider;

        if (provider === 'azure') {
            const voice = AzureTts.resolveAzureVoice({
                requestedVoice: request.voiceName,
                speaker: request.speaker,
                roleName: request.roleName,
                defaultVoice: settings.azureTtsVoice,
                voiceMap: settings.azureTtsVoiceMap,
            });
            return `azure:${voice}:${settings.azureTtsRate}:${settings.azureTtsPitch}:${request.text}`;
        }

        if (provider === 'chirp3') {
            const voice = Chirp3Tts.resolveChirp3Voice({
                requestedVoice: request.voiceName,
                speaker: request.speaker,
                roleName: request.roleName,
                locale: settings.chirp3TtsLocale,
                defaultVoice: settings.chirp3TtsVoice,
                voiceMap: settings.chirp3TtsVoiceMap,
            });
            return `chirp3:${voice.name}:${settings.chirp3TtsSpeakingRate}:${request.text}`;
        }

        return `${provider}:${request.voiceName}-${request.text}-${request.stylePrompt}`;
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    clearCache(): void {
        this.cache.clear();
        radioMonitor.log('TTS', 'Cache cleared', 'info');
    }

    getQueueStatus(): { active: number; pending: number; cacheSize: number } {
        return {
            active: this.activeRequests,
            pending: this.waitingQueue.length,
            cacheSize: this.cache.size
        };
    }
}

// 单例导出
export const ttsAgent = new TTSAgent();
