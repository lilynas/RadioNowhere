import { describe, it, expect, vi, afterEach } from 'vitest';
import { getReadAloudVoiceName, buildReadAloudUrl } from '../microsoft-tts';
import { buildOpenAiSpeechUrl, resolveOpenAiVoice } from '../openai-tts';
import { buildFishTtsUrl, resolveFishReferenceId } from '../fish-tts';
import {
    buildAzureTtsUrl,
    resolveAzureVoice,
    buildAzureSingleSsml,
    buildAzureBatchSsml,
} from '../azure-tts';
import {
    buildChirp3TtsUrl,
    buildChirp3AuthHeaders,
    resolveChirp3Voice,
    decodeChirp3AudioResponse,
    CHIRP3_VOICES,
} from '../chirp3-tts';
import { RESIDENT_ROLE_SLOTS } from '../role-voice-map';
import { getAvailableVoices } from '../voice-provider';
import { buildStylePrompt } from '../style-prompt-builder';
import * as SettingsModule from '@shared/services/storage-service/settings';

describe('电台角色', () => {
    it('为夜话的两位常驻搭档和热线分配不同声音', () => {
        const voices = ['Rasalgethi', 'Laomedeia', 'Iapetus'];
        expect(new Set(voices.map(v => getReadAloudVoiceName(v))).size).toBe(3);
        expect(new Set(voices.map(v => resolveOpenAiVoice(v))).size).toBe(3);
    });

    it('按角色设定表演，不强制每个台都用深夜女主播的节奏', () => {
        const style = buildStylePrompt('host1', 'serious', '林致，快节奏新闻播报');
        expect(style).toContain('林致');
        expect(style).not.toMatch(/深夜电台|温柔知性|女主持人/);
    });
});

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

describe('azure-tts (Azure Speech F0 / Standard REST)', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('builds region and custom endpoint URLs cleanly', () => {
        expect(buildAzureTtsUrl('eastus')).toBe('https://eastus.tts.speech.microsoft.com/cognitiveservices/v1');
        expect(buildAzureTtsUrl('SoutheastAsia')).toBe('https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1');
        expect(buildAzureTtsUrl('eastus', 'https://azure-proxy.example.com/')).toBe('https://azure-proxy.example.com/cognitiveservices/v1');
        expect(buildAzureTtsUrl('eastus', 'https://azure-proxy.example.com/cognitiveservices/v1')).toBe('https://azure-proxy.example.com/cognitiveservices/v1');
    });

    it('assigns 12 distinct default voices to all 12 resident roles and supports custom overrides', () => {
        const resolvedAll = RESIDENT_ROLE_SLOTS.map(slot =>
            resolveAzureVoice({ requestedVoice: slot.key, roleName: slot.roleName })
        );
        expect(new Set(resolvedAll).size).toBe(RESIDENT_ROLE_SLOTS.length);

        // 支持按槽位键、角色名覆盖，且兼容 DragonHD 音色格式
        expect(resolveAzureVoice({
            requestedVoice: 'Rasalgethi',
            roleName: '阿哲',
            voiceMap: { Rasalgethi: 'zh-CN-Yunfan:DragonHDLatestNeural' },
        })).toBe('zh-CN-Yunfan:DragonHDLatestNeural');

        expect(resolveAzureVoice({
            requestedVoice: 'Laomedeia',
            roleName: '小鱼',
            voiceMap: { 小鱼: 'zh-CN-Xiaoxiao:DragonHDFlashLatestNeural' },
        })).toBe('zh-CN-Xiaoxiao:DragonHDFlashLatestNeural');
    });

    it('builds escaped single-voice SSML with optional prosody', () => {
        const plain = buildAzureSingleSsml({
            text: '（停顿）A & B <测试>',
            voiceName: 'zh-CN-YunxiNeural',
        });
        expect(plain).toContain('<voice name="zh-CN-YunxiNeural">A &amp; B &lt;测试&gt;</voice>');
        expect(plain).not.toContain('<prosody');

        const styled = buildAzureSingleSsml({
            text: '你好',
            voiceName: 'zh-CN-XiaoxiaoNeural',
            rate: 10,
            pitch: -5,
        });
        expect(styled).toContain('<prosody rate="+10%" pitch="-5%">你好</prosody>');
    });

    it('builds multi-voice batch SSML keeping <break> inside <voice> and merging consecutive same-voice lines', () => {
        const ssml = buildAzureBatchSsml({
            lines: [
                { voiceName: 'zh-CN-YunxiNeural', text: '那把伞我真是借的。', pause: 100 },
                { voiceName: 'zh-CN-YunxiNeural', text: '真的。', pause: 120 },
                { voiceName: 'zh-CN-XiaoxiaoNeural', text: '跟谁借的？', pause: 80 },
                { voiceName: 'zh-CN-YunjianNeural', text: '我在现场看着呢。' },
            ],
        });

        // 连续两句阿哲合并为一个 <voice>，总共 3 个 <voice> 标签
        const voiceMatches = ssml.match(/<voice name="[^"]+">/g) || [];
        expect(voiceMatches).toHaveLength(3);
        expect(ssml).toContain('<voice name="zh-CN-YunxiNeural">那把伞我真是借的。<break time="100ms"/>真的。<break time="120ms"/></voice>');
        expect(ssml).toContain('<voice name="zh-CN-XiaoxiaoNeural">跟谁借的？<break time="80ms"/></voice>');
        expect(ssml).toContain('<voice name="zh-CN-YunjianNeural">我在现场看着呢。</voice>');
        // 不能在 </voice> 之外出现 <break>
        expect(ssml).not.toMatch(/<\/voice>\s*<break/);
    });

    it('exposes Azure zh-CN voices through getAvailableVoices', () => {
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'azure',
        });
        const voices = getAvailableVoices();
        expect(voices.some(v => v.id === 'zh-CN-YunxiNeural')).toBe(true);
        expect(voices.some(v => v.id === 'zh-CN-Xiaoxiao:DragonHDFlashLatestNeural')).toBe(true);
    });
});

describe('chirp3-tts (Google Cloud Chirp 3 HD)', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('includes all 30 official Chirp 3 HD voices and normalizes Sulafar -> Sulafat', () => {
        expect(CHIRP3_VOICES).toHaveLength(30);
        const sulafat = resolveChirp3Voice({ requestedVoice: 'Sulafar', locale: 'cmn-CN' });
        expect(sulafat).toEqual({
            languageCode: 'cmn-CN',
            name: 'cmn-CN-Chirp3-HD-Sulafat',
            voiceId: 'Sulafat',
        });
    });

    it('assigns 12 distinct Chirp 3 HD voices to all 12 resident roles and honors independent overrides', () => {
        const resolvedAll = RESIDENT_ROLE_SLOTS.map(slot =>
            resolveChirp3Voice({ requestedVoice: slot.key, roleName: slot.roleName, locale: 'cmn-CN' }).name
        );
        expect(new Set(resolvedAll).size).toBe(RESIDENT_ROLE_SLOTS.length);

        const overridden = resolveChirp3Voice({
            requestedVoice: 'Rasalgethi',
            roleName: '阿哲',
            locale: 'cmn-CN',
            voiceMap: { Rasalgethi: 'Fenrir' },
        });
        expect(overridden.name).toBe('cmn-CN-Chirp3-HD-Fenrir');

        // 支持直接传入带语言前缀的完整音色名
        const fullOverride = resolveChirp3Voice({
            requestedVoice: 'Laomedeia',
            roleName: '小鱼',
            locale: 'cmn-CN',
            voiceMap: { 小鱼: 'en-US-Chirp3-HD-Zephyr' },
        });
        expect(fullOverride).toEqual({
            languageCode: 'en-US',
            name: 'en-US-Chirp3-HD-Zephyr',
            voiceId: 'Zephyr',
        });
    });

    it('builds Chirp 3 HD URLs, auth headers (API Key vs OAuth), and decodes base64 audioContent', () => {
        expect(buildChirp3TtsUrl()).toBe('https://texttospeech.googleapis.com/v1/text:synthesize');
        expect(buildChirp3TtsUrl('https://tts-proxy.example.com/v1/')).toBe('https://tts-proxy.example.com/v1/text:synthesize');

        expect(buildChirp3AuthHeaders('AIzaTestKey123')).toEqual({
            'Content-Type': 'application/json',
            'x-goog-api-key': 'AIzaTestKey123',
        });
        expect(buildChirp3AuthHeaders('ya29.token-xyz')).toEqual({
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ya29.token-xyz',
        });

        const buf = decodeChirp3AudioResponse({ audioContent: btoa('ID3mockmp3') });
        expect(new TextDecoder().decode(buf)).toBe('ID3mockmp3');
    });

    it('exposes locale-prefixed Chirp 3 HD voices through getAvailableVoices', () => {
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'chirp3',
            chirp3TtsLocale: 'cmn-CN',
        });
        const voices = getAvailableVoices();
        expect(voices).toHaveLength(30);
        expect(voices.some(v => v.id === 'cmn-CN-Chirp3-HD-Aoede')).toBe(true);
    });
});
