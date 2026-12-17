/**
 * Google Cloud Text-to-Speech — Chirp 3: HD Voices
 *
 * 官方 REST API:
 *   POST https://texttospeech.googleapis.com/v1/text:synthesize
 * Auth:
 *   x-goog-api-key: <GCP_API_KEY>   (或 Authorization: Bearer <OAUTH_TOKEN>)
 * Payload:
 *   {
 *     input: { text },
 *     voice: { languageCode: "cmn-CN", name: "cmn-CN-Chirp3-HD-Aoede" },
 *     audioConfig: { audioEncoding: "MP3", speakingRate: 1.0 }
 *   }
 *
 * 特性：
 * - 完整收录全部 30 个官方 Chirp 3 HD 星名音色，与电台全部 12 位常驻角色天然一一独立映射
 * - 支持独立的多角色音色映射覆盖（chirp3TtsVoiceMap）
 * - 支持按句合成并依次播放（兼容电话热线滤镜与多角色交替对话）
 */

import { getSettings, RoleVoiceMap } from '@shared/services/storage-service/settings';
import { apiFetch } from '@shared/services/ai-service';
import { radioMonitor } from '@shared/services/monitor-service';
import { TTSRequest } from '@shared/types/radio-core';
import { filterStageDirections } from './microsoft-tts';
import { lookupCustomRoleVoice } from './role-voice-map';

// ================== Types & Constants ==================

export interface Chirp3TtsContext {
    createController: () => AbortController;
    releaseController: (controller: AbortController) => void;
}

export interface Chirp3VoiceInfo {
    id: string;
    gender: 'male' | 'female' | 'neutral';
    style: string;
}

export const CHIRP3_LOCALES = [
    { id: 'cmn-CN', label: 'cmn-CN (中文普通话)' },
    { id: 'en-US', label: 'en-US (美式英语)' },
    { id: 'en-GB', label: 'en-GB (英式英语)' },
    { id: 'ja-JP', label: 'ja-JP (日语)' },
    { id: 'ko-KR', label: 'ko-KR (韩语)' },
    { id: 'fr-FR', label: 'fr-FR (法语)' },
    { id: 'de-DE', label: 'de-DE (德语)' },
    { id: 'es-US', label: 'es-US (美式西语)' },
] as const;

/**
 * 全部 30 个官方 Google Cloud Chirp 3: HD 音色
 */
export const CHIRP3_VOICES: readonly Chirp3VoiceInfo[] = [
    { id: 'Achernar', gender: 'female', style: '柔软轻盈 · Soft' },
    { id: 'Achird', gender: 'male', style: '友好亲切 · Friendly' },
    { id: 'Algenib', gender: 'male', style: '低沉质感 · Gravelly' },
    { id: 'Algieba', gender: 'male', style: '圆润顺滑 · Smooth' },
    { id: 'Alnilam', gender: 'male', style: '坚定有力 · Firm' },
    { id: 'Aoede', gender: 'female', style: '清澈温柔 · Breezy' },
    { id: 'Autonoe', gender: 'female', style: '明亮成熟 · Bright' },
    { id: 'Callirrhoe', gender: 'female', style: '轻松自然 · Easy-going' },
    { id: 'Charon', gender: 'male', style: '专业播报 · Informative' },
    { id: 'Despina', gender: 'female', style: '温暖顺滑 · Smooth' },
    { id: 'Enceladus', gender: 'male', style: '低沉气声 · Breathy' },
    { id: 'Erinome', gender: 'female', style: '清脆透亮 · Clear' },
    { id: 'Fenrir', gender: 'male', style: '热情饱满 · Excitable' },
    { id: 'Gacrux', gender: 'male', style: '成熟稳重 · Mature' },
    { id: 'Iapetus', gender: 'male', style: '清晰直率 · Clear' },
    { id: 'Kore', gender: 'female', style: '坚定专业 · Firm' },
    { id: 'Laomedeia', gender: 'female', style: '轻快活泼 · Upbeat' },
    { id: 'Leda', gender: 'female', style: '年轻活力 · Youthful' },
    { id: 'Orus', gender: 'male', style: '沉稳坚定 · Firm' },
    { id: 'Puck', gender: 'male', style: '活泼开朗 · Upbeat' },
    { id: 'Pulcherrima', gender: 'female', style: '明快向前 · Forward' },
    { id: 'Rasalgethi', gender: 'male', style: '对话自然 · Informative' },
    { id: 'Sadachbia', gender: 'male', style: '低沉磁性 · Lively' },
    { id: 'Sadaltager', gender: 'male', style: '博学知性 · Knowledgeable' },
    { id: 'Schedar', gender: 'male', style: '平稳均匀 · Even' },
    { id: 'Sulafat', gender: 'female', style: '温暖舒适 · Warm' },
    { id: 'Umbriel', gender: 'male', style: '轻松随和 · Easy-going' },
    { id: 'Vindemiatrix', gender: 'female', style: '温柔细腻 · Gentle' },
    { id: 'Zephyr', gender: 'female', style: '清晰明亮 · Bright' },
    { id: 'Zubenelgenubi', gender: 'male', style: '轻松随意 · Casual' },
] as const;

const DEFAULT_CHIRP3_ENDPOINT = 'https://texttospeech.googleapis.com';
const DEFAULT_CHIRP3_LOCALE = 'cmn-CN';
const DEFAULT_CHIRP3_VOICE = 'Aoede';

const CHIRP3_VOICE_BY_LOWER = new Map<string, string>(
    CHIRP3_VOICES.map(v => [v.id.toLowerCase(), v.id])
);
// 兼容 radio-core.ts 中 Sulafar 的拼写，归一化到官方名称 Sulafat
CHIRP3_VOICE_BY_LOWER.set('sulafar', 'Sulafat');

const FULL_CHIRP3_VOICE_RE = /^([a-z]{2,3}-[A-Z]{2})-Chirp3-HD-([A-Za-z]+)$/;

// ================== Helpers ==================

/**
 * 构建 Google Cloud Text-to-Speech REST URL
 */
export function buildChirp3TtsUrl(endpoint?: string): string {
    const raw = (endpoint || DEFAULT_CHIRP3_ENDPOINT).trim().replace(/\/+$/, '');
    if (raw.endsWith('/text:synthesize')) {
        return raw;
    }
    if (raw.endsWith('/v1') || raw.endsWith('/v1beta1')) {
        return `${raw}/text:synthesize`;
    }
    return `${raw}/v1/text:synthesize`;
}

/**
 * 根据密钥格式构建鉴权头：
 * - "Bearer ..." 或 "ya29..." -> Authorization: Bearer ...
 * - 标准 Google Cloud API Key ("AIza..." 等) -> x-goog-api-key
 */
export function buildChirp3AuthHeaders(apiKey: string): Record<string, string> {
    const trimmed = apiKey.trim();
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    };
    if (/^Bearer\s+/i.test(trimmed)) {
        headers['Authorization'] = trimmed;
    } else if (trimmed.startsWith('ya29.')) {
        headers['Authorization'] = `Bearer ${trimmed}`;
    } else {
        headers['x-goog-api-key'] = trimmed;
    }
    return headers;
}

function parseChirp3VoiceSpec(
    raw: string | undefined,
    defaultLocale: string
): { languageCode: string; name: string; voiceId: string } | undefined {
    const trimmed = raw?.trim();
    if (!trimmed) return undefined;

    const fullMatch = trimmed.match(FULL_CHIRP3_VOICE_RE);
    if (fullMatch) {
        const canonical = CHIRP3_VOICE_BY_LOWER.get(fullMatch[2].toLowerCase()) || fullMatch[2];
        return {
            languageCode: fullMatch[1],
            name: `${fullMatch[1]}-Chirp3-HD-${canonical}`,
            voiceId: canonical,
        };
    }

    const canonical = CHIRP3_VOICE_BY_LOWER.get(trimmed.toLowerCase());
    if (canonical) {
        return {
            languageCode: defaultLocale,
            name: `${defaultLocale}-Chirp3-HD-${canonical}`,
            voiceId: canonical,
        };
    }

    return undefined;
}

/**
 * 解析 Google Cloud Chirp 3 HD 音色（独立多角色映射）
 */
export function resolveChirp3Voice(params: {
    requestedVoice?: string;
    speaker?: string;
    roleName?: string;
    locale?: string;
    defaultVoice?: string;
    voiceMap?: RoleVoiceMap;
}): { languageCode: string; name: string; voiceId: string } {
    const locale = params.locale?.trim() || DEFAULT_CHIRP3_LOCALE;

    // 1. 优先用户在该渠道下配置的独立角色覆盖
    const custom = lookupCustomRoleVoice({
        voiceMap: params.voiceMap,
        requestedVoice: params.requestedVoice,
        speaker: params.speaker,
        roleName: params.roleName,
    });
    if (custom) {
        const parsedCustom = parseChirp3VoiceSpec(custom, locale);
        if (parsedCustom) return parsedCustom;
    }

    // 2. 直接解析请求的音色名（全名或 30 星名）
    const parsedDirect = parseChirp3VoiceSpec(params.requestedVoice, locale);
    if (parsedDirect) return parsedDirect;

    // 3. 回退到设置中的默认音色
    const parsedDefault = parseChirp3VoiceSpec(params.defaultVoice, locale);
    if (parsedDefault) return parsedDefault;

    return {
        languageCode: locale,
        name: `${locale}-Chirp3-HD-${DEFAULT_CHIRP3_VOICE}`,
        voiceId: DEFAULT_CHIRP3_VOICE,
    };
}

/**
 * 解码 Google Cloud TTS 返回的 base64 audioContent
 */
export function decodeChirp3AudioResponse(data: unknown): ArrayBuffer {
    const audioContent = (data as { audioContent?: string } | null)?.audioContent;
    if (!audioContent || typeof audioContent !== 'string') {
        throw new Error('Google Chirp 3 HD TTS Error: missing audioContent in response');
    }

    const binaryString = atob(audioContent);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
}

// ================== Main API ==================

/**
 * 调用 Google Cloud Text-to-Speech Chirp 3 HD REST API
 */
export async function callChirp3TTSApi(
    request: TTSRequest,
    context: Chirp3TtsContext
): Promise<ArrayBuffer> {
    const settings = getSettings();

    const cleanText = filterStageDirections(request.text);
    if (!cleanText) {
        throw new Error('No text to speak after filtering stage directions');
    }

    const apiKey = (settings.chirp3TtsApiKey || '').trim();
    if (!apiKey) {
        throw new Error('Google Cloud Chirp 3 HD API Key 未配置');
    }

    const url = buildChirp3TtsUrl(settings.chirp3TtsEndpoint);
    const resolved = resolveChirp3Voice({
        requestedVoice: request.voiceName,
        speaker: request.speaker,
        roleName: request.roleName,
        locale: settings.chirp3TtsLocale,
        defaultVoice: settings.chirp3TtsVoice,
        voiceMap: settings.chirp3TtsVoiceMap,
    });

    const speakingRate = Number.isFinite(settings.chirp3TtsSpeakingRate)
        ? Math.max(0.25, Math.min(2.0, settings.chirp3TtsSpeakingRate))
        : 1.0;

    radioMonitor.updateStatus('TTS', 'BUSY', `Chirp 3 HD: ${cleanText.slice(0, 15)}...`);
    radioMonitor.log('TTS', `Chirp 3 HD [${resolved.name}]: ${cleanText.slice(0, 20)}...`, 'info');

    const abortController = context.createController();
    try {
        const response = await apiFetch(url, {
            method: 'POST',
            headers: buildChirp3AuthHeaders(apiKey),
            body: {
                input: { text: cleanText },
                voice: {
                    languageCode: resolved.languageCode,
                    name: resolved.name,
                },
                audioConfig: {
                    audioEncoding: 'MP3',
                    speakingRate,
                },
            },
            signal: abortController.signal,
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Google Chirp 3 HD TTS Error: ${response.status} - ${errorText.slice(0, 200)}`);
        }

        return decodeChirp3AudioResponse(await response.json());
    } finally {
        context.releaseController(abortController);
    }
}
