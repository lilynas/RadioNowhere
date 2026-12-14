/**
 * Fish Audio Native TTS - 原生 /v1/tts 接口适配
 * 文档参考: https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech
 *
 * POST https://api.fish.audio/v1/tts
 * Headers:
 *   Authorization: Bearer <API_KEY>
 *   Content-Type: application/json
 *   model: s3-pro | s2-pro | s1 | speech-1.6 | speech-1.5
 * Body:
 *   { text, reference_id?, format: "mp3", latency: "normal" | "balanced" }
 */

import { getSettings } from '@shared/services/storage-service/settings';
import { apiFetch } from '@shared/services/ai-service';
import { radioMonitor } from '@shared/services/monitor-service';
import { filterStageDirections } from './microsoft-tts';

// ================== Types & Constants ==================

export interface FishTtsContext {
    createController: () => AbortController;
    releaseController: (controller: AbortController) => void;
}

export const FISH_TTS_MODELS = [
    { id: 's3-pro', label: 'S3 Pro (最新高质量)' },
    { id: 's2-pro', label: 'S2 Pro (推荐 · 表现力强)' },
    { id: 's1', label: 'OpenAudio S1' },
    { id: 'speech-1.6', label: 'Speech 1.6' },
    { id: 'speech-1.5', label: 'Speech 1.5' },
] as const;

const DEFAULT_FISH_ENDPOINT = 'https://api.fish.audio';

// Fish Audio reference_id 通常为 32 位十六进制字符串（或 UUID）
const FISH_REFERENCE_ID_RE = /^[a-f0-9]{24,36}$/i;

/**
 * 构建 Fish Audio /v1/tts 请求 URL
 */
export function buildFishTtsUrl(endpoint?: string): string {
    const raw = (endpoint || DEFAULT_FISH_ENDPOINT).trim().replace(/\/+$/, '');
    if (raw.endsWith('/v1/tts')) {
        return raw;
    }
    if (raw.endsWith('/v1')) {
        return `${raw}/tts`;
    }
    return `${raw}/v1/tts`;
}

/**
 * 解析 Fish Audio reference_id
 * 若脚本指定的 voiceName 本身是合法的 Fish 模型 ID 则优先使用，否则使用设置中的默认 reference_id
 */
export function resolveFishReferenceId(voiceName?: string, defaultReferenceId?: string): string | undefined {
    const candidate = voiceName?.trim();
    if (candidate && FISH_REFERENCE_ID_RE.test(candidate.replace(/-/g, ''))) {
        return candidate;
    }
    const fallback = defaultReferenceId?.trim();
    return fallback || undefined;
}

// ================== Main API ==================

/**
 * 调用 Fish Audio 原生 TTS API
 */
export async function callFishTTSApi(
    text: string,
    voiceName: string,
    context: FishTtsContext
): Promise<ArrayBuffer> {
    const settings = getSettings();

    const cleanText = filterStageDirections(text);
    if (!cleanText.trim()) {
        throw new Error('No text to speak after filtering stage directions');
    }

    const apiKey = (settings.fishTtsApiKey || '').trim();
    if (!apiKey) {
        throw new Error('Fish Audio API Key 未配置');
    }

    const url = buildFishTtsUrl(settings.fishTtsEndpoint);
    const model = (settings.fishTtsModel || 's2-pro').trim();
    const referenceId = resolveFishReferenceId(voiceName, settings.fishTtsReferenceId);
    const latency = settings.fishTtsLatency === 'balanced' ? 'balanced' : 'normal';

    const body: Record<string, unknown> = {
        text: cleanText,
        format: 'mp3',
        mp3_bitrate: 128,
        latency,
    };

    if (referenceId) {
        body.reference_id = referenceId;
    }

    radioMonitor.updateStatus('TTS', 'BUSY', `Fish Audio: ${cleanText.slice(0, 15)}...`);
    radioMonitor.log('TTS', `Fish Audio [${model}${referenceId ? `/${referenceId.slice(0, 8)}` : ''}]: ${cleanText.slice(0, 20)}...`, 'info');

    const abortController = context.createController();
    try {
        const response = await apiFetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
                'model': model,
            },
            body,
            signal: abortController.signal,
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Fish Audio TTS Error: ${response.status} - ${errorText.slice(0, 200)}`);
        }

        return await response.arrayBuffer();
    } finally {
        context.releaseController(abortController);
    }
}
