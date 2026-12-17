/**
 * OpenAI TTS - 标准 OpenAI /v1/audio/speech 接口
 * 兼容官方 OpenAI 及各类 OpenAI-compatible 音频转发服务
 */

import { getSettings } from '@shared/services/storage-service/settings';
import { apiFetch } from '@shared/services/ai-service';
import { radioMonitor } from '@shared/services/monitor-service';
import { filterStageDirections } from './microsoft-tts';

// ================== Types & Constants ==================

export interface OpenAiTtsContext {
    createController: () => AbortController;
    releaseController: (controller: AbortController) => void;
}

export const OPENAI_TTS_VOICES = [
    { id: 'alloy', name: 'Alloy', gender: 'neutral' as const, style: '中性平衡 · 清晰自然' },
    { id: 'ash', name: 'Ash', gender: 'male' as const, style: '男声 · 沉稳直接' },
    { id: 'ballad', name: 'Ballad', gender: 'female' as const, style: '女声 · 柔和抒情' },
    { id: 'coral', name: 'Coral', gender: 'female' as const, style: '女声 · 温暖亲切' },
    { id: 'echo', name: 'Echo', gender: 'male' as const, style: '男声 · 清朗温和' },
    { id: 'fable', name: 'Fable', gender: 'neutral' as const, style: '中性 · 叙事感强' },
    { id: 'nova', name: 'Nova', gender: 'female' as const, style: '女声 · 明亮活力' },
    { id: 'onyx', name: 'Onyx', gender: 'male' as const, style: '男声 · 低沉磁性' },
    { id: 'sage', name: 'Sage', gender: 'female' as const, style: '女声 · 冷静知性' },
    { id: 'shimmer', name: 'Shimmer', gender: 'female' as const, style: '女声 · 柔和清澈' },
    { id: 'verse', name: 'Verse', gender: 'male' as const, style: '男声 · 富有表现力' },
] as const;

const OPENAI_VOICE_SET = new Set<string>(OPENAI_TTS_VOICES.map(v => v.id));

// 从 Gemini/内置角色音色名平滑映射到 OpenAI 标准音色
const FALLBACK_VOICE_MAP: Record<string, string> = {
    Aoede: 'shimmer',
    Kore: 'sage',
    Leda: 'nova',
    Despina: 'coral',
    Gacrux: 'onyx',
    Charon: 'ash',
    Puck: 'fable',
    Sadachbia: 'verse',
    Rasalgethi: 'echo',
    Laomedeia: 'coral',
    Achird: 'echo',
    Iapetus: 'ash',
    Fenrir: 'echo',
    Zephyr: 'nova',
};

/**
 * 归一化 OpenAI TTS 音色名
 */
export function resolveOpenAiVoice(requestedVoice?: string, defaultVoice?: string): string {
    const trimmed = requestedVoice?.trim();
    if (trimmed) {
        const lower = trimmed.toLowerCase();
        if (OPENAI_VOICE_SET.has(lower)) return lower;
        if (FALLBACK_VOICE_MAP[trimmed]) return FALLBACK_VOICE_MAP[trimmed];
    }
    const fallback = defaultVoice?.trim().toLowerCase();
    if (fallback && OPENAI_VOICE_SET.has(fallback)) return fallback;
    return 'nova';
}

/**
 * 构建标准 OpenAI /v1/audio/speech URL
 */
export function buildOpenAiSpeechUrl(endpoint?: string): string {
    const raw = (endpoint || 'https://api.openai.com').trim().replace(/\/+$/, '');
    if (raw.endsWith('/audio/speech')) {
        return raw;
    }
    if (raw.endsWith('/v1')) {
        return `${raw}/audio/speech`;
    }
    return `${raw}/v1/audio/speech`;
}

// ================== Main API ==================

/**
 * 调用标准 OpenAI TTS API (POST /v1/audio/speech)
 */
export async function callOpenAiTTSApi(
    text: string,
    voiceName: string,
    context: OpenAiTtsContext
): Promise<ArrayBuffer> {
    const settings = getSettings();

    const cleanText = filterStageDirections(text);
    if (!cleanText.trim()) {
        throw new Error('No text to speak after filtering stage directions');
    }

    const apiKey = (settings.openaiTtsApiKey || settings.apiKey || '').trim();
    if (!apiKey) {
        throw new Error('OpenAI TTS API Key 未配置');
    }

    const fallbackEndpoint = settings.apiType === 'openai' && settings.endpoint
        ? settings.endpoint
        : 'https://api.openai.com';
    const url = buildOpenAiSpeechUrl(settings.openaiTtsEndpoint || fallbackEndpoint);
    const model = (settings.openaiTtsModel || 'tts-1').trim();
    const voice = resolveOpenAiVoice(voiceName, settings.openaiTtsVoice);
    const speed = Number.isFinite(settings.openaiTtsSpeed)
        ? Math.max(0.25, Math.min(4.0, settings.openaiTtsSpeed))
        : 1.0;

    radioMonitor.updateStatus('TTS', 'BUSY', `OpenAI TTS: ${cleanText.slice(0, 15)}...`);
    radioMonitor.log('TTS', `OpenAI TTS [${model}/${voice}]: ${cleanText.slice(0, 20)}...`, 'info');

    const abortController = context.createController();
    try {
        const response = await apiFetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
            },
            body: {
                model,
                input: cleanText,
                voice,
                response_format: 'mp3',
                speed,
            },
            signal: abortController.signal,
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`OpenAI TTS Error: ${response.status} - ${errorText.slice(0, 200)}`);
        }

        return await response.arrayBuffer();
    } finally {
        context.releaseController(abortController);
    }
}
