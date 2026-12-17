/**
 * Microsoft TTS - 适配 yy4382/read-aloud 新版转发器接口
 * 参考: https://github.com/yy4382/read-aloud
 * API: GET /api/synthesis?voiceName=zh-CN-XiaoxiaoNeural&text=...&rate=...&pitch=...&volume=...&format=...&token=...
 */

import { getSettings } from '@shared/services/storage-service/settings';
import { ALL_VOICES, VoiceName } from '@shared/types/radio-core';
import { apiFetch } from '@shared/services/ai-service';
import { radioMonitor } from '@shared/services/monitor-service';
import { getMicrosoftFullVoiceName } from './voice-provider';

// ================== Types ==================

export interface MicrosoftTtsContext {
    createController: () => AbortController;
    releaseController: (controller: AbortController) => void;
}

const DEFAULT_READ_ALOUD_ENDPOINT = 'https://ra.yfi.moe';
const DEFAULT_READ_ALOUD_VOICE = 'zh-CN-XiaoxiaoNeural';
const DEFAULT_AUDIO_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

// ================== Text Filtering ==================

/**
 * 过滤舞台指令和描述文本
 * 移除 (音乐声渐弱)、【旁白】 等内容
 */
export function filterStageDirections(text: string): string {
    return text
        // 移除中文括号内容 (舞台指令)
        .replace(/（[^）]*）/g, '')
        // 移除英文括号内容
        .replace(/\([^)]*\)/g, '')
        // 移除方括号内容 [旁白]
        .replace(/\[[^\]]*\]/g, '')
        // 移除中文方括号内容 【旁白】
        .replace(/【[^】]*】/g, '')
        // 清理多余空白
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * 将各种格式的微软音色名归一化为 yy4382/read-aloud 要求的 ShortName
 * 例如:
 *  - "zh-CN-XiaoxiaoNeural" -> "zh-CN-XiaoxiaoNeural"
 *  - "Microsoft Server Speech Text to Speech Voice (zh-CN, XiaoxiaoNeural)" -> "zh-CN-XiaoxiaoNeural"
 *  - "XiaoxiaoNeural" -> "zh-CN-XiaoxiaoNeural"
 */
export function getReadAloudVoiceName(voiceName: string): string {
    const trimmed = voiceName?.trim();
    if (!trimmed) return DEFAULT_READ_ALOUD_VOICE;

    // 1. 已经是标准 ShortName (如 zh-CN-XiaoxiaoNeural, en-US-JennyNeural)
    if (/^[a-z]{2,3}-[A-Z]{2,4}-[A-Za-z0-9]+Neural$/i.test(trimmed)) {
        return trimmed;
    }

    // 2. 完整 Azure 格式 -> 提取 locale 和 shortName
    const fullMatch = trimmed.match(/\(([a-z]{2,3}-[A-Z]{2,4}),\s*([^)]+)\)/i);
    if (fullMatch) {
        return `${fullMatch[1]}-${fullMatch[2].trim()}`;
    }

    // 内置演员使用 Gemini ID，不能让不同的角色都回落到默认晓晓。
    const builtIn = ALL_VOICES[trimmed as VoiceName];
    if (builtIn) {
        const voices: Record<string, string> = {
            Charon: 'Yunyang', Sadachbia: 'Yunjian', Gacrux: 'Yunyang',
            Rasalgethi: 'Yunxi', Laomedeia: 'Xiaoyi', Iapetus: 'Yunjian',
            Leda: 'Xiaoyi', Puck: 'Yunxi', Kore: 'Xiaoxiao',
        };
        const name = voices[trimmed] ?? (builtIn.gender === 'male' ? 'Yunxi' : 'Xiaoxiao');
        return `zh-CN-${name}Neural`;
    }

    // 3. 通过本地微软音色表反查完整名再转换
    const fullName = getMicrosoftFullVoiceName(trimmed);
    const mappedMatch = fullName.match(/\(([a-z]{2,3}-[A-Z]{2,4}),\s*([^)]+)\)/i);
    if (mappedMatch) {
        return `${mappedMatch[1]}-${mappedMatch[2].trim()}`;
    }

    return DEFAULT_READ_ALOUD_VOICE;
}

/**
 * 构建 yy4382/read-aloud /api/synthesis 请求 URL
 */
export function buildReadAloudUrl(params: {
    endpoint: string;
    text: string;
    voiceName: string;
    token?: string;
    rate?: number;
    pitch?: number;
    volume?: number;
    format?: string;
}): string {
    const base = (params.endpoint || DEFAULT_READ_ALOUD_ENDPOINT).trim().replace(/\/+$/, '');
    const synthesisPath = base.endsWith('/api/synthesis') ? base : `${base}/api/synthesis`;

    const query = new URLSearchParams();
    query.set('text', params.text);
    query.set('voiceName', getReadAloudVoiceName(params.voiceName));
    query.set('format', params.format || DEFAULT_AUDIO_FORMAT);

    // SSML prosody 参数转换：rate (-10..10 -> -50%..+50%), pitch (-10..10 -> -20Hz..+20Hz), volume (0..100 -> -100%..+0%)
    if (typeof params.rate === 'number' && Number.isFinite(params.rate) && params.rate !== 0) {
        const clampedRate = Math.max(-10, Math.min(10, params.rate));
        const pct = Math.round(clampedRate * 5);
        query.set('rate', `${pct > 0 ? '+' : ''}${pct}%`);
    }

    if (typeof params.pitch === 'number' && Number.isFinite(params.pitch) && params.pitch !== 0) {
        const clampedPitch = Math.max(-10, Math.min(10, params.pitch));
        const hz = Math.round(clampedPitch * 2);
        query.set('pitch', `${hz > 0 ? '+' : ''}${hz}Hz`);
    }

    if (typeof params.volume === 'number' && Number.isFinite(params.volume) && params.volume !== 100) {
        const clampedVol = Math.max(0, Math.min(100, params.volume));
        const delta = Math.round(clampedVol - 100);
        query.set('volume', `${delta}%`);
    }

    if (params.token?.trim()) {
        query.set('token', params.token.trim());
    }

    return `${synthesisPath}?${query.toString()}`;
}

// ================== Microsoft TTS API ==================

/**
 * 调用 yy4382/read-aloud TTS API
 * 优先直连，若遇 CORS 失败自动经 /api/proxy 二进制透传
 */
export async function callMicrosoftTTSApi(
    text: string,
    voiceName: string,
    context: MicrosoftTtsContext
): Promise<ArrayBuffer> {
    const settings = getSettings();

    const cleanText = filterStageDirections(text);
    if (!cleanText.trim()) {
        throw new Error('No text to speak after filtering stage directions');
    }

    const shortVoice = getReadAloudVoiceName(voiceName || settings.msTtsVoice);
    const url = buildReadAloudUrl({
        endpoint: settings.msTtsEndpoint || DEFAULT_READ_ALOUD_ENDPOINT,
        text: cleanText,
        voiceName: shortVoice,
        token: settings.msTtsAuthKey,
        rate: settings.msTtsRate,
        pitch: settings.msTtsPitch,
        volume: settings.msTtsVolume,
    });

    radioMonitor.updateStatus('TTS', 'BUSY', `Microsoft TTS: ${cleanText.slice(0, 15)}...`);
    radioMonitor.log('TTS', `Read-Aloud TTS [${shortVoice}]: ${cleanText.slice(0, 20)}...`, 'info');

    const abortController = context.createController();
    try {
        const response = await apiFetch(url, {
            method: 'GET',
            headers: {},
            signal: abortController.signal
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Microsoft TTS Error: ${response.status} - ${errorText.slice(0, 200)}`);
        }

        return await response.arrayBuffer();
    } finally {
        context.releaseController(abortController);
    }
}
