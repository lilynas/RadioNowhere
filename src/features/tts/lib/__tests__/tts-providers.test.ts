import { describe, it, expect } from 'vitest';
import { getReadAloudVoiceName, buildReadAloudUrl } from '../microsoft-tts';
import { buildOpenAiSpeechUrl, resolveOpenAiVoice } from '../openai-tts';
import { buildFishTtsUrl, resolveFishReferenceId } from '../fish-tts';

describe('microsoft-tts (yy4382/read-aloud)', () => {
    it('normalizes short names, full Azure names, and local names to ShortName', () => {
        expect(getReadAloudVoiceName('zh-CN-XiaoxiaoNeural')).toBe('zh-CN-XiaoxiaoNeural');
        expect(
            getReadAloudVoiceName('Microsoft Server Speech Text to Speech Voice (zh-CN, YunxiNeural)')
        ).toBe('zh-CN-YunxiNeural');
        expect(getReadAloudVoiceName('XiaoxiaoNeural')).toBe('zh-CN-XiaoxiaoNeural');
        expect(getReadAloudVoiceName('')).toBe('zh-CN-XiaoxiaoNeural');
    });

    it('builds /api/synthesis URL with query token and optional prosody params', () => {
        const url = new URL(
            buildReadAloudUrl({
                endpoint: 'https://ra.yfi.moe/',
                text: '你好世界',
                voiceName: 'zh-CN-YunxiNeural',
                token: 'my-secret',
                rate: 2,
                pitch: -3,
                volume: 80,
            })
        );

        expect(url.origin + url.pathname).toBe('https://ra.yfi.moe/api/synthesis');
        expect(url.searchParams.get('text')).toBe('你好世界');
        expect(url.searchParams.get('voiceName')).toBe('zh-CN-YunxiNeural');
        expect(url.searchParams.get('token')).toBe('my-secret');
        expect(url.searchParams.get('rate')).toBe('+10%');
        expect(url.searchParams.get('pitch')).toBe('-6Hz');
        expect(url.searchParams.get('volume')).toBe('-20%');
        expect(url.searchParams.get('format')).toBe('audio-24khz-48kbitrate-mono-mp3');
    });

    it('omits optional params when at default values', () => {
        const url = new URL(
            buildReadAloudUrl({
                endpoint: 'https://ra.yfi.moe',
                text: '测试',
                voiceName: 'zh-CN-XiaoxiaoNeural',
                rate: 0,
                pitch: 0,
                volume: 100,
            })
        );
        expect(url.searchParams.has('token')).toBe(false);
        expect(url.searchParams.has('rate')).toBe(false);
        expect(url.searchParams.has('pitch')).toBe(false);
        expect(url.searchParams.has('volume')).toBe(false);
    });
});

describe('openai-tts (/v1/audio/speech)', () => {
    it('builds standard /v1/audio/speech URLs for various endpoint shapes', () => {
        expect(buildOpenAiSpeechUrl('https://api.openai.com')).toBe('https://api.openai.com/v1/audio/speech');
        expect(buildOpenAiSpeechUrl('https://relay.example.com/v1/')).toBe('https://relay.example.com/v1/audio/speech');
        expect(buildOpenAiSpeechUrl('https://relay.example.com/v1/audio/speech')).toBe('https://relay.example.com/v1/audio/speech');
    });

    it('resolves OpenAI voices and maps Gemini voice names gracefully', () => {
        expect(resolveOpenAiVoice('onyx')).toBe('onyx');
        expect(resolveOpenAiVoice('Nova')).toBe('nova');
        expect(resolveOpenAiVoice('Aoede')).toBe('shimmer');
        expect(resolveOpenAiVoice('Gacrux')).toBe('onyx');
        expect(resolveOpenAiVoice('UnknownVoice', 'coral')).toBe('coral');
    });
});

describe('fish-tts (/v1/tts)', () => {
    it('builds /v1/tts URLs cleanly', () => {
        expect(buildFishTtsUrl('https://api.fish.audio')).toBe('https://api.fish.audio/v1/tts');
        expect(buildFishTtsUrl('https://proxy.example.com/v1/')).toBe('https://proxy.example.com/v1/tts');
        expect(buildFishTtsUrl('https://proxy.example.com/v1/tts')).toBe('https://proxy.example.com/v1/tts');
    });

    it('resolves valid hex Fish reference IDs and falls back to default', () => {
        const validId = '9a9cf47702da476aa4629e2506d4a857';
        const defaultId = '802e3bc2b27e49c2995d23ef70e6ac89';
        expect(resolveFishReferenceId(validId, defaultId)).toBe(validId);
        expect(resolveFishReferenceId('Aoede', defaultId)).toBe(defaultId);
        expect(resolveFishReferenceId('Aoede', '')).toBeUndefined();
    });
});
