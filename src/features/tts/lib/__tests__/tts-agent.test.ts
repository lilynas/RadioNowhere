import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TTSAgent } from '../tts-agent';
import * as GeminiTts from '../gemini-tts';
import * as MicrosoftTts from '../microsoft-tts';
import * as AzureTts from '../azure-tts';
import * as Chirp3Tts from '../chirp3-tts';
import * as SettingsModule from '@shared/services/storage-service/settings';

vi.mock('../gemini-tts', () => ({
    callGeminiTTSApi: vi.fn(),
    callGeminiSingleSpeakerBatchApi: vi.fn(),
    callGeminiMultiSpeakerBatchApi: vi.fn(),
}));

vi.mock('../microsoft-tts', () => ({
    callMicrosoftTTSApi: vi.fn(),
}));

vi.mock('../azure-tts', async () => {
    const actual = await vi.importActual<typeof import('../azure-tts')>('../azure-tts');
    return {
        ...actual,
        callAzureTTSApi: vi.fn(),
        callAzureBatchTTSApi: vi.fn(),
    };
});

vi.mock('../chirp3-tts', async () => {
    const actual = await vi.importActual<typeof import('../chirp3-tts')>('../chirp3-tts');
    return {
        ...actual,
        callChirp3TTSApi: vi.fn(),
    };
});

describe('TTSAgent', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            apiKey: 'test-gemini-key',
            ttsProvider: 'gemini',
        });
    });

    it('enforces max concurrency of 5 and aborts ALL in-flight and queued requests without hanging', async () => {
        const agent = new TTSAgent(10);
        const abortedSignals: AbortSignal[] = [];

        vi.mocked(GeminiTts.callGeminiTTSApi).mockImplementation((_req, ctx) => {
            const controller = ctx.createController();
            abortedSignals.push(controller.signal);
            return new Promise<ArrayBuffer>((_resolve, reject) => {
                controller.signal.addEventListener('abort', () => {
                    ctx.releaseController(controller);
                    const err = new Error('aborted');
                    err.name = 'AbortError';
                    reject(err);
                });
            });
        });

        // 启动 7 个并发请求：5 个在途 + 2 个在 waitingQueue 排队
        const promises = Array.from({ length: 7 }, (_, i) =>
            agent.generateSpeech(`Line ${i}`, 'host1')
        );

        // 等待微任务让前 5 个进入执行、后 2 个进入排队
        await new Promise(r => setTimeout(r, 20));
        expect(abortedSignals.length).toBe(5);
        expect(agent.getQueueStatus().active).toBe(5);
        expect(agent.getQueueStatus().pending).toBe(2);

        // 触发 abort()
        agent.abort();

        // 所有 5 个在途信号都应被中止
        expect(abortedSignals.every(s => s.aborted)).toBe(true);

        // 所有 7 个 Promise（含排队的 2 个）都必须迅速 settle，不能挂起
        const results = await Promise.all(promises);
        expect(results).toHaveLength(7);
        expect(results.every(r => !r.success && r.error === 'Request aborted')).toBe(true);
        expect(agent.getQueueStatus().active).toBe(0);
        expect(agent.getQueueStatus().pending).toBe(0);
    });

    it('evicts oldest entries when LRU cache exceeds limit', async () => {
        const agent = new TTSAgent(2);
        let callCount = 0;

        vi.mocked(GeminiTts.callGeminiTTSApi).mockImplementation(async () => {
            callCount++;
            return new ArrayBuffer(128);
        });

        await agent.generateSpeech('A', 'host1');
        await agent.generateSpeech('B', 'host1');
        expect(agent.getQueueStatus().cacheSize).toBe(2);
        expect(callCount).toBe(2);

        // 命中缓存 A（A 刷新为最新，B 变为最旧）
        await agent.generateSpeech('A', 'host1');
        expect(callCount).toBe(2);

        // 写入 C -> 淘汰 B
        await agent.generateSpeech('C', 'host1');
        expect(agent.getQueueStatus().cacheSize).toBe(2);
        expect(callCount).toBe(3);

        // B 已被淘汰，应重新触发 API
        await agent.generateSpeech('B', 'host1');
        expect(callCount).toBe(4);
    });

    it('falls back to Gemini TTS when Microsoft TTS returns 401 and Gemini key is present', async () => {
        const agent = new TTSAgent(5);
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            apiKey: 'test-gemini-key',
            ttsProvider: 'microsoft',
        });

        vi.mocked(MicrosoftTts.callMicrosoftTTSApi).mockRejectedValueOnce(
            new Error('Microsoft TTS Error: 401 - Unauthorized')
        );
        vi.mocked(GeminiTts.callGeminiTTSApi).mockResolvedValueOnce(new ArrayBuffer(256));

        const res = await agent.generateSpeech('Hello fallback', 'host1');
        expect(res.success).toBe(true);
        expect(res.audioData?.byteLength).toBe(256);
        expect(GeminiTts.callGeminiTTSApi).toHaveBeenCalledTimes(1);
    });

    it('returns success: false cleanly when batched TTS fails', async () => {
        const agent = new TTSAgent(5);
        vi.mocked(GeminiTts.callGeminiSingleSpeakerBatchApi).mockRejectedValueOnce(
            new Error('Batch API 500')
        );

        const res = await agent.generateBatchedSpeech([
            { speaker: 'host1', text: 'Test line' }
        ]);
        expect(res.success).toBe(false);
        expect(res.error).toContain('Batch API 500');
        expect(agent.getQueueStatus().active).toBe(0);
    });

    it('supports Azure multi-speaker batched SSML and attaches roleName from active cast', async () => {
        const agent = new TTSAgent(5);
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'azure',
            azureTtsApiKey: 'azure-key',
            azureTtsRegion: 'eastus',
        });

        agent.setActiveCast({
            showType: 'talk',
            showName: '脱口秀',
            members: [
                { roleId: 'host1', roleName: '阿哲', voiceName: 'Rasalgethi', personality: '主咖' },
                { roleId: 'host2', roleName: '小鱼', voiceName: 'Laomedeia', personality: '搭档' },
            ],
        });

        vi.mocked(AzureTts.callAzureBatchTTSApi).mockResolvedValueOnce(new ArrayBuffer(512));

        const res = await agent.generateBatchedSpeech([
            { speaker: 'host1', text: '那把伞我真是借的。' },
            { speaker: 'host2', text: '跟谁借的？' },
        ]);

        expect(res.success).toBe(true);
        expect(res.audioData?.byteLength).toBe(512);
        expect(AzureTts.callAzureBatchTTSApi).toHaveBeenCalledWith(
            [
                expect.objectContaining({ speaker: 'host1', roleName: '阿哲', voiceName: 'Rasalgethi' }),
                expect.objectContaining({ speaker: 'host2', roleName: '小鱼', voiceName: 'Laomedeia' }),
            ],
            expect.any(Object)
        );
    });

    it('routes Chirp 3 HD per-line speech and isolates cache across providers and custom voice overrides', async () => {
        const agent = new TTSAgent(10);
        const settingsSpy = vi.spyOn(SettingsModule, 'getSettings');

        settingsSpy.mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'chirp3',
            chirp3TtsApiKey: 'AIza-chirp3-key',
            chirp3TtsLocale: 'cmn-CN',
        });

        vi.mocked(Chirp3Tts.callChirp3TTSApi)
            .mockResolvedValueOnce(new ArrayBuffer(100))
            .mockResolvedValueOnce(new ArrayBuffer(200));

        const first = await agent.generateSpeech('同一句台词', 'host1', {
            voiceName: 'Rasalgethi',
            roleName: '阿哲',
        });
        expect(first.success).toBe(true);
        expect(first.audioData?.byteLength).toBe(100);

        // 覆盖阿哲的 Chirp 3 HD 音色后，不能误命中旧缓存
        settingsSpy.mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'chirp3',
            chirp3TtsApiKey: 'AIza-chirp3-key',
            chirp3TtsLocale: 'cmn-CN',
            chirp3TtsVoiceMap: { Rasalgethi: 'Fenrir' },
        });

        const second = await agent.generateSpeech('同一句台词', 'host1', {
            voiceName: 'Rasalgethi',
            roleName: '阿哲',
        });
        expect(second.success).toBe(true);
        expect(second.audioData?.byteLength).toBe(200);
        expect(Chirp3Tts.callChirp3TTSApi).toHaveBeenCalledTimes(2);
    });
});
