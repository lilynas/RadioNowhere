/**
 * Azure Speech Service REST TTS (F0 / Standard)
 *
 * 官方 REST API:
 *   POST https://<region>.tts.speech.microsoft.com/cognitiveservices/v1
 * Headers:
 *   Ocp-Apim-Subscription-Key: <API_KEY>
 *   Content-Type: application/ssml+xml
 *   X-Microsoft-OutputFormat: audio-24khz-96kbitrate-mono-mp3
 *   User-Agent: RadioNowhere
 *
 * 特性：
 * - 独立多角色音色映射（覆盖全部 12 位常驻 DJ/热线 + 30 内置音色 + 用户自定义覆盖）
 * - 支持单次 SSML 多 <voice> 批量合成，极大降低 Azure F0（20 req/min）的请求消耗
 * - 内置轻量级 F0 滑动窗口限速保护（60 秒最多 18 次请求，不阻塞正常低频请求）
 */

import { getSettings, RoleVoiceMap } from '@shared/services/storage-service/settings';
import { apiFetch } from '@shared/services/ai-service';
import { radioMonitor } from '@shared/services/monitor-service';
import { ALL_VOICES, MoodType, TTSRequest, VoiceName } from '@shared/types/radio-core';
import { MICROSOFT_TTS_VOICES } from '@features/voice-profiles/lib/microsoft-voices';
import { filterStageDirections } from './microsoft-tts';
import { lookupCustomRoleVoice } from './role-voice-map';

// ================== Types & Constants ==================

export interface AzureTtsContext {
    createController: () => AbortController;
    releaseController: (controller: AbortController) => void;
}

export interface AzureBatchScriptItem {
    speaker: string;
    roleName?: string;
    text: string;
    voiceName?: string;
    pause?: number;
    mood?: MoodType;
}

export const AZURE_REGIONS = [
    { id: 'eastus', label: 'East US (美国东部)' },
    { id: 'eastasia', label: 'East Asia (香港)' },
    { id: 'southeastasia', label: 'Southeast Asia (新加坡)' },
    { id: 'japaneast', label: 'Japan East (日本东部)' },
    { id: 'westus2', label: 'West US 2 (美国西部 2)' },
    { id: 'koreacentral', label: 'Korea Central (韩国中部)' },
    { id: 'westeurope', label: 'West Europe (西欧)' },
] as const;

export const AZURE_ZH_VOICES = [
    { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓 (Xiaoxiao)', gender: 'female' as const, style: '灵动自然 · 多风格' },
    { id: 'zh-CN-YunxiNeural', name: '云希 (Yunxi)', gender: 'male' as const, style: '阳光自然 · 对话感强' },
    { id: 'zh-CN-YunjianNeural', name: '云健 (Yunjian)', gender: 'male' as const, style: '厚实直爽 · 运动/热线' },
    { id: 'zh-CN-XiaoyiNeural', name: '晓伊 (Xiaoyi)', gender: 'female' as const, style: '活泼可爱 · 元气流行' },
    { id: 'zh-CN-YunyangNeural', name: '云扬 (Yunyang)', gender: 'male' as const, style: '专业播报 · 新闻资讯' },
    { id: 'zh-CN-XiaochenNeural', name: '晓辰 (Xiaochen)', gender: 'female' as const, style: '知性优雅 · 城市观察' },
    { id: 'zh-CN-XiaohanNeural', name: '晓涵 (Xiaohan)', gender: 'female' as const, style: '温柔细腻 · 深夜爵士' },
    { id: 'zh-CN-XiaozhenNeural', name: '晓甄 (Xiaozhen)', gender: 'female' as const, style: '沉稳干练 · 深度新闻' },
    { id: 'zh-CN-XiaomoNeural', name: '晓墨 (Xiaomo)', gender: 'female' as const, style: '端庄大气 · 多角色演绎' },
    { id: 'zh-CN-XiaoruiNeural', name: '晓睿 (Xiaorui)', gender: 'female' as const, style: '沉稳理性 · 旁白评论' },
    { id: 'zh-CN-XiaoxuanNeural', name: '晓璇 (Xiaoxuan)', gender: 'female' as const, style: '清新温润 · 叙事' },
    { id: 'zh-CN-XiaomengNeural', name: '晓梦 (Xiaomeng)', gender: 'female' as const, style: '甜美轻柔 · 闲聊' },
    { id: 'zh-CN-YunfengNeural', name: '云枫 (Yunfeng)', gender: 'male' as const, style: '低沉磁性 · 公路蓝调' },
    { id: 'zh-CN-YunhaoNeural', name: '云皓 (Yunhao)', gender: 'male' as const, style: '活力时髦 · 娱乐夜游' },
    { id: 'zh-CN-YunyeNeural', name: '云野 (Yunye)', gender: 'male' as const, style: '故事旁白 · 温和克制' },
    { id: 'zh-CN-YunzeNeural', name: '云泽 (Yunze)', gender: 'male' as const, style: '醇厚纪录片 · 黑胶爵士' },
    { id: 'zh-CN-XiaoxiaoMultilingualNeural', name: '晓晓多语种 (Multilingual)', gender: 'female' as const, style: '中英混读自然' },
    { id: 'zh-CN-Xiaoxiao:DragonHDFlashLatestNeural', name: '晓晓 DragonHD Flash', gender: 'female' as const, style: '高清低延迟 (部分区域)' },
    { id: 'zh-CN-Yunfan:DragonHDLatestNeural', name: '云帆 DragonHD', gender: 'male' as const, style: '高清拟人 (部分区域)' },
] as const;

const DEFAULT_AZURE_REGION = 'eastus';
const DEFAULT_AZURE_VOICE = 'zh-CN-XiaoxiaoNeural';
const DEFAULT_OUTPUT_FORMAT = 'audio-24khz-96kbitrate-mono-mp3';
const AZURE_MAX_VOICE_TAGS = 50;
const AZURE_MAX_SSML_BYTES = 48 * 1024;

// 支持标准 Neural、MultilingualNeural、方言及 DragonHD (含冒号) 格式
const AZURE_VOICE_SHORTNAME_RE = /^[a-z]{2,3}-[A-Z]{2,4}(?:-[a-z]{2,12})?-[A-Za-z0-9:_-]+Neural$/;

/**
 * 全部 30 个内置声线槽位 -> 独立的 Azure Neural 音色映射
 * 12 位常驻主机/热线各占唯一音色，其余 18 个动态角色同样分散到不同声线
 */
export const DEFAULT_AZURE_VOICE_MAP: Record<VoiceName, string> = {
    // 12 位常驻角色（互不重复）
    Rasalgethi: 'zh-CN-YunxiNeural',     // 阿哲 · 城市夜话
    Laomedeia: 'zh-CN-XiaoxiaoNeural',   // 小鱼 · 城市夜话
    Iapetus: 'zh-CN-YunjianNeural',      // 热线听众 · 城市夜话
    Despina: 'zh-CN-XiaochenNeural',     // 禾苗 · 无处电台
    Achird: 'zh-CN-YunyeNeural',         // 北河 · 无处电台
    Gacrux: 'zh-CN-YunzeNeural',         // 老陆 · 爵士台日间
    Aoede: 'zh-CN-XiaohanNeural',        // 苏晚 · 爵士台深夜
    Sadachbia: 'zh-CN-YunfengNeural',    // 老雷 · 蓝调台
    Leda: 'zh-CN-XiaoyiNeural',          // Momo · 流行台日间
    Puck: 'zh-CN-YunhaoNeural',          // 阿K · 流行台夜游
    Charon: 'zh-CN-YunyangNeural',       // 林致 · 资讯台日间
    Kore: 'zh-CN-XiaozhenNeural',        // 沈静 / 报时 · 资讯台晚间

    // 18 位动态嘉宾/广播剧角色
    Zephyr: 'zh-CN-XiaoxuanNeural',
    Fenrir: 'zh-CN-YunhaoNeural',
    Orus: 'zh-CN-YunyangNeural',
    Callirrhoe: 'zh-CN-XiaomoNeural',
    Autonoe: 'zh-CN-XiaoruiNeural',
    Umbriel: 'zh-CN-YunyeNeural',
    Enceladus: 'zh-CN-YunfengNeural',
    Algieba: 'zh-CN-YunzeNeural',
    Erinome: 'zh-CN-XiaomengNeural',
    Algenib: 'zh-CN-XiaoyanNeural',
    Achernar: 'zh-TW-HsiaoYuNeural',
    Alnilam: 'zh-CN-YunjianNeural',
    Schedar: 'zh-CN-XiaoruiNeural',
    Pulcherrima: 'zh-CN-XiaoyiNeural',
    Zubenelgenubi: 'zh-TW-YunJheNeural',
    Vindemiatrix: 'zh-TW-HsiaoChenNeural',
    Sadaltager: 'zh-CN-YunzeNeural',
    Sulafar: 'zh-CN-YunxiNeural',
};

// ================== F0 Rate Pacer (20 req/min guard) ==================

const F0_WINDOW_MS = 60_000;
const F0_SAFE_REQUESTS_PER_WINDOW = 18;
const recentRequestTimestamps: number[] = [];

export function resetAzureRateLimiter(): void {
    recentRequestTimestamps.length = 0;
}

async function waitForF0RateSlot(signal: AbortSignal): Promise<void> {
    while (true) {
        if (signal.aborted) {
            const err = new Error('Request aborted');
            err.name = 'AbortError';
            throw err;
        }
        const now = Date.now();
        while (recentRequestTimestamps.length > 0 && now - recentRequestTimestamps[0] >= F0_WINDOW_MS) {
            recentRequestTimestamps.shift();
        }
        if (recentRequestTimestamps.length < F0_SAFE_REQUESTS_PER_WINDOW) {
            recentRequestTimestamps.push(now);
            return;
        }
        const waitMs = Math.max(100, F0_WINDOW_MS - (now - recentRequestTimestamps[0]) + 50);
        radioMonitor.log('TTS', `Azure F0 rate guard: waiting ${waitMs}ms`, 'trace');
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
                signal.removeEventListener('abort', onAbort);
                resolve();
            }, waitMs);
            const onAbort = () => {
                clearTimeout(timer);
                const err = new Error('Request aborted');
                err.name = 'AbortError';
                reject(err);
            };
            signal.addEventListener('abort', onAbort, { once: true });
        });
    }
}

// ================== Helpers ==================

/**
 * 构建 Azure Speech REST TTS URL
 */
export function buildAzureTtsUrl(region?: string, customEndpoint?: string): string {
    const custom = customEndpoint?.trim().replace(/\/+$/, '');
    if (custom) {
        if (custom.endsWith('/cognitiveservices/v1')) {
            return custom;
        }
        return `${custom}/cognitiveservices/v1`;
    }
    const cleanRegion = (region || DEFAULT_AZURE_REGION)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '') || DEFAULT_AZURE_REGION;
    return `https://${cleanRegion}.tts.speech.microsoft.com/cognitiveservices/v1`;
}

function normalizeAzureVoiceShortName(raw?: string): string | undefined {
    const trimmed = raw?.trim();
    if (!trimmed) return undefined;

    if (AZURE_VOICE_SHORTNAME_RE.test(trimmed)) {
        return trimmed;
    }

    // 兼容完整格式: Microsoft Server Speech Text to Speech Voice (zh-CN, XiaoxiaoNeural)
    const fullMatch = trimmed.match(/\(([a-z]{2,3}-[A-Z]{2,4}),\s*([^)]+)\)/i);
    if (fullMatch) {
        return `${fullMatch[1]}-${fullMatch[2].trim()}`;
    }

    // 兼容无 locale 的简写: XiaoxiaoNeural -> zh-CN-XiaoxiaoNeural
    const matched = MICROSOFT_TTS_VOICES.find(v => v.name.toLowerCase() === trimmed.toLowerCase());
    if (matched) {
        return `${matched.locale}-${matched.name}`;
    }

    return undefined;
}

/**
 * 解析 Azure Speech 音色（独立多角色映射）
 */
export function resolveAzureVoice(params: {
    requestedVoice?: string;
    speaker?: string;
    roleName?: string;
    defaultVoice?: string;
    voiceMap?: RoleVoiceMap;
}): string {
    // 1. 优先用户自定义的独立角色映射
    const custom = lookupCustomRoleVoice({
        voiceMap: params.voiceMap,
        requestedVoice: params.requestedVoice,
        speaker: params.speaker,
        roleName: params.roleName,
    });
    if (custom) {
        const normalizedCustom = normalizeAzureVoiceShortName(custom);
        if (normalizedCustom) return normalizedCustom;
    }

    // 2. 如果请求的 voiceName 本身已经是合法 Azure 音色 ShortName
    const direct = normalizeAzureVoiceShortName(params.requestedVoice);
    if (direct) return direct;

    // 3. 按内置 30 角色槽位映射到独立 Azure Neural 音色
    const slotKey = params.requestedVoice?.trim() as VoiceName | undefined;
    if (slotKey && slotKey in DEFAULT_AZURE_VOICE_MAP) {
        return DEFAULT_AZURE_VOICE_MAP[slotKey];
    }

    // 4. 根据内置性别兜底
    if (slotKey && slotKey in ALL_VOICES) {
        return ALL_VOICES[slotKey].gender === 'male' ? 'zh-CN-YunxiNeural' : 'zh-CN-XiaoxiaoNeural';
    }

    // 5. 用户默认音色或最终兜底
    return normalizeAzureVoiceShortName(params.defaultVoice) || DEFAULT_AZURE_VOICE;
}

function escapeXml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function extractLocale(voiceName: string): string {
    const match = voiceName.match(/^([a-z]{2,3}-[A-Z]{2,4})/i);
    return match ? match[1] : 'zh-CN';
}

function wrapProsody(escapedText: string, rate: number, pitch: number): string {
    const clampedRate = Number.isFinite(rate) ? Math.max(-50, Math.min(50, Math.round(rate))) : 0;
    const clampedPitch = Number.isFinite(pitch) ? Math.max(-20, Math.min(20, Math.round(pitch))) : 0;
    if (clampedRate === 0 && clampedPitch === 0) {
        return escapedText;
    }
    const attrs: string[] = [];
    if (clampedRate !== 0) {
        attrs.push(`rate="${clampedRate > 0 ? '+' : ''}${clampedRate}%"`);
    }
    if (clampedPitch !== 0) {
        attrs.push(`pitch="${clampedPitch > 0 ? '+' : ''}${clampedPitch}%"`);
    }
    return `<prosody ${attrs.join(' ')}>${escapedText}</prosody>`;
}

/**
 * 构建单句 Azure SSML
 */
export function buildAzureSingleSsml(params: {
    text: string;
    voiceName: string;
    rate?: number;
    pitch?: number;
}): string {
    const cleanText = filterStageDirections(params.text);
    if (!cleanText) {
        throw new Error('No text to speak after filtering stage directions');
    }
    const lang = extractLocale(params.voiceName);
    const body = wrapProsody(escapeXml(cleanText), params.rate ?? 0, params.pitch ?? 0);
    return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${escapeXml(params.voiceName)}">${body}</voice></speak>`;
}

/**
 * 构建多角色批量 Azure SSML（单次请求支持多达 50 个 <voice> 块）
 * 相邻同音色台词自动合并到同一个 <voice> 中并用 <break/> 衔接，进一步压缩标签数
 */
export function buildAzureBatchSsml(params: {
    lines: Array<{ text: string; voiceName: string; pause?: number }>;
    rate?: number;
    pitch?: number;
}): string {
    const prepared: Array<{ cleanText: string; voiceName: string; pauseMs: number }> = [];

    for (const line of params.lines) {
        const cleanText = filterStageDirections(line.text);
        if (!cleanText) continue;
        const pauseMs = typeof line.pause === 'number' && Number.isFinite(line.pause)
            ? Math.max(0, Math.min(700, Math.round(line.pause)))
            : (cleanText.length <= 12 ? 80 : 160);
        prepared.push({ cleanText, voiceName: line.voiceName, pauseMs });
    }

    if (prepared.length === 0) {
        throw new Error('No text to speak after filtering stage directions');
    }

    // 合并相邻相同音色的台词，减少 <voice> 节点数
    const groups: Array<{ voiceName: string; segments: Array<{ cleanText: string; pauseMs: number; isLastOverall: boolean }> }> = [];
    for (let i = 0; i < prepared.length; i++) {
        const item = prepared[i];
        const isLastOverall = i === prepared.length - 1;
        const prev = groups[groups.length - 1];
        if (prev && prev.voiceName === item.voiceName) {
            prev.segments.push({ cleanText: item.cleanText, pauseMs: item.pauseMs, isLastOverall });
        } else {
            groups.push({
                voiceName: item.voiceName,
                segments: [{ cleanText: item.cleanText, pauseMs: item.pauseMs, isLastOverall }],
            });
        }
    }

    if (groups.length > AZURE_MAX_VOICE_TAGS) {
        throw new Error(`Azure SSML voice elements (${groups.length}) exceed limit of ${AZURE_MAX_VOICE_TAGS}`);
    }

    const lang = extractLocale(groups[0].voiceName);
    const rate = params.rate ?? 0;
    const pitch = params.pitch ?? 0;

    const voiceBlocks = groups.map(group => {
        const inner = group.segments.map(seg => {
            const spoken = wrapProsody(escapeXml(seg.cleanText), rate, pitch);
            if (!seg.isLastOverall && seg.pauseMs > 0) {
                return `${spoken}<break time="${seg.pauseMs}ms"/>`;
            }
            return spoken;
        }).join('');
        return `<voice name="${escapeXml(group.voiceName)}">${inner}</voice>`;
    }).join('');

    const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}">${voiceBlocks}</speak>`;

    if (new TextEncoder().encode(ssml).byteLength > AZURE_MAX_SSML_BYTES) {
        throw new Error('Azure SSML payload exceeds safe size limit');
    }

    return ssml;
}

// ================== Main API ==================

async function postAzureSsml(
    ssml: string,
    context: AzureTtsContext,
    logLabel: string
): Promise<ArrayBuffer> {
    const settings = getSettings();
    const apiKey = (settings.azureTtsApiKey || '').trim();
    if (!apiKey) {
        throw new Error('Azure Speech API Key 未配置');
    }

    const url = buildAzureTtsUrl(settings.azureTtsRegion, settings.azureTtsEndpoint);
    const abortController = context.createController();

    try {
        await waitForF0RateSlot(abortController.signal);

        radioMonitor.updateStatus('TTS', 'BUSY', `Azure Speech: ${logLabel}`);
        const response = await apiFetch(url, {
            method: 'POST',
            headers: {
                'Ocp-Apim-Subscription-Key': apiKey,
                'Content-Type': 'application/ssml+xml',
                'X-Microsoft-OutputFormat': DEFAULT_OUTPUT_FORMAT,
                'User-Agent': 'RadioNowhere',
            },
            body: ssml,
            signal: abortController.signal,
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Azure Speech TTS Error: ${response.status} - ${errorText.slice(0, 200)}`);
        }

        const buffer = await response.arrayBuffer();
        if (buffer.byteLength === 0) {
            throw new Error('Azure Speech TTS Error: empty audio response');
        }
        return buffer;
    } finally {
        context.releaseController(abortController);
    }
}

/**
 * 单句 Azure Speech REST TTS
 */
export async function callAzureTTSApi(
    request: TTSRequest,
    context: AzureTtsContext
): Promise<ArrayBuffer> {
    const settings = getSettings();
    const voiceName = resolveAzureVoice({
        requestedVoice: request.voiceName,
        speaker: request.speaker,
        roleName: request.roleName,
        defaultVoice: settings.azureTtsVoice,
        voiceMap: settings.azureTtsVoiceMap,
    });

    const ssml = buildAzureSingleSsml({
        text: request.text,
        voiceName,
        rate: settings.azureTtsRate,
        pitch: settings.azureTtsPitch,
    });

    radioMonitor.log('TTS', `Azure Speech [${voiceName}]: ${request.text.slice(0, 20)}...`, 'info');
    return postAzureSsml(ssml, context, `${voiceName} · ${request.text.slice(0, 15)}...`);
}

/**
 * 多角色批量 Azure Speech REST TTS（单次 SSML 请求合成整个对话块）
 */
export async function callAzureBatchTTSApi(
    scripts: AzureBatchScriptItem[],
    context: AzureTtsContext
): Promise<ArrayBuffer> {
    const settings = getSettings();
    const lines = scripts.map(script => ({
        text: script.text,
        pause: script.pause,
        voiceName: resolveAzureVoice({
            requestedVoice: script.voiceName,
            speaker: script.speaker,
            roleName: script.roleName,
            defaultVoice: settings.azureTtsVoice,
            voiceMap: settings.azureTtsVoiceMap,
        }),
    }));

    const uniqueVoices = Array.from(new Set(lines.map(l => l.voiceName)));
    const ssml = buildAzureBatchSsml({
        lines,
        rate: settings.azureTtsRate,
        pitch: settings.azureTtsPitch,
    });

    radioMonitor.log(
        'TTS',
        `Azure Batch SSML [${uniqueVoices.join(', ')}]: ${lines.length} lines`,
        'info'
    );
    return postAzureSsml(ssml, context, `Batch (${lines.length} lines, ${uniqueVoices.length} voices)`);
}
