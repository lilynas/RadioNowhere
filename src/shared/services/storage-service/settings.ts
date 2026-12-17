/**
 * Settings Store - LocalStorage-based persistent API configuration
 */

const STORAGE_KEY = "radio_nowhere_settings";

export type ApiType = "openai" | "gemini" | "vertexai";
export type TTSProvider = "gemini" | "azure" | "chirp3" | "microsoft" | "openai" | "fish";
export type RoleVoiceMap = Record<string, string>;

export interface IApiSettings {
    endpoint: string;      // API base URL (e.g., https://api.openai.com)
    apiKey: string;        // API Key
    modelName: string;     // Model name (e.g., gpt-4o, gemini-2.5-flash)
    apiType: ApiType;      // API format type: openai or gemini

    // Vertex AI 特定配置
    gcpProject: string;    // GCP Project ID
    gcpLocation: string;   // GCP Region (e.g., us-central1)

    // TTS 独立配置
    ttsProvider: TTSProvider;  // TTS 渠道: gemini 或 microsoft
    ttsEndpoint: string;   // TTS API Endpoint (留空则使用官方)
    ttsApiKey: string;     // TTS API Key (可以和主 key 不同)
    ttsModel: string;      // TTS Model name
    ttsVoice: string;      // 默认语音 (Gemini)
    ttsUseVertex: boolean; // 是否在 TTS 时使用 Vertex AI 配置

    // Microsoft TTS (yy4382/read-aloud) 配置
    msTtsEndpoint: string;     // read-aloud API 地址 (默认: https://ra.yfi.moe)
    msTtsVoice: string;        // Microsoft 音色 ShortName (如 zh-CN-XiaoxiaoNeural)
    msTtsVolume: number;       // 音量 (0-100)
    msTtsRate: number;         // 语速 (-10 to 10)
    msTtsPitch: number;        // 音调 (-10 to 10)
    msTtsAuthKey: string;      // 可选的 query token 参数

    // 标准 OpenAI TTS (/v1/audio/speech) 配置
    openaiTtsEndpoint: string; // OpenAI TTS Endpoint (留空则沿用主 endpoint 或官方)
    openaiTtsApiKey: string;   // OpenAI TTS API Key (留空则沿用主 apiKey)
    openaiTtsModel: string;    // 模型名 (tts-1, tts-1-hd, gpt-4o-mini-tts 等)
    openaiTtsVoice: string;    // 默认音色 (alloy, nova, onyx, shimmer 等)
    openaiTtsSpeed: number;    // 语速 (0.25 - 4.0)

    // Fish Audio 原生 TTS (/v1/tts) 配置
    fishTtsEndpoint: string;     // 默认: https://api.fish.audio
    fishTtsApiKey: string;       // Fish Audio API Key
    fishTtsModel: string;        // HTTP header model (s3-pro, s2-pro, s1, speech-1.6 等)
    fishTtsReferenceId: string;  // 可选音色模型 ID (reference_id)
    fishTtsLatency: "normal" | "balanced"; // 延迟模式

    // Azure Speech Service (F0 / Standard REST TTS) 配置
    azureTtsRegion: string;      // Azure 区域 (如 eastus, eastasia, southeastasia)
    azureTtsApiKey: string;      // Azure Speech Subscription Key
    azureTtsEndpoint: string;    // 可选自定义转发/终结点地址
    azureTtsVoice: string;       // 默认兜底音色 (如 zh-CN-XiaoxiaoNeural)
    azureTtsRate: number;        // 语速百分比 (-50 到 50)
    azureTtsPitch: number;       // 音调百分比 (-20 到 20)
    azureTtsVoiceMap: RoleVoiceMap; // 独立多角色音色映射

    // Google Cloud Text-to-Speech (Chirp 3 HD) 配置
    chirp3TtsEndpoint: string;   // 默认: https://texttospeech.googleapis.com
    chirp3TtsApiKey: string;     // Google Cloud API Key (AIza...) 或 OAuth Token (ya29...)
    chirp3TtsLocale: string;     // 语言区域 (默认 cmn-CN)
    chirp3TtsVoice: string;      // 默认兜底音色 (如 Aoede 或 cmn-CN-Chirp3-HD-Aoede)
    chirp3TtsSpeakingRate: number; // 语速 (0.25 - 2.0)
    chirp3TtsVoiceMap: RoleVoiceMap; // 独立多角色音色映射

    // 现实世界感知配置（Phase 3）
    weatherCity: string;         // 城市名（Open-Meteo 免 Key 实时天气，留空不播天气）
    customNewsEndpoint: string;  // 可选自定义 RSS 或 DailyHotApi JSON 地址

    // 可选音乐服务。只接受只读 API 所需的标识，不使用账户密码或应用 Secret。
    jamendoClientId: string;
    lastfmApiKey: string;

    // 播放配置
    preloadBlockCount: number;  // 提前准备的 block 数量 (推荐: 5)
}

export const DEFAULT_SETTINGS: IApiSettings = {
    endpoint: "",
    apiKey: "",
    modelName: "gpt-4o",
    apiType: "openai",
    gcpProject: "",
    gcpLocation: "us-central1",
    // Gemini TTS
    ttsProvider: "gemini",
    ttsEndpoint: "",
    ttsApiKey: "",
    ttsModel: "gemini-2.5-flash-preview-tts",
    ttsVoice: "Aoede",
    ttsUseVertex: false,
    // Microsoft TTS (yy4382/read-aloud)
    msTtsEndpoint: "https://ra.yfi.moe",
    msTtsVoice: "zh-CN-XiaoxiaoNeural",
    msTtsVolume: 100,
    msTtsRate: 0,
    msTtsPitch: 0,
    msTtsAuthKey: "",
    // OpenAI TTS
    openaiTtsEndpoint: "",
    openaiTtsApiKey: "",
    openaiTtsModel: "tts-1",
    openaiTtsVoice: "nova",
    openaiTtsSpeed: 1.0,
    // Fish Audio TTS
    fishTtsEndpoint: "https://api.fish.audio",
    fishTtsApiKey: "",
    fishTtsModel: "s2-pro",
    fishTtsReferenceId: "",
    fishTtsLatency: "normal",
    // Azure Speech (F0 / Standard)
    azureTtsRegion: "eastus",
    azureTtsApiKey: "",
    azureTtsEndpoint: "",
    azureTtsVoice: "zh-CN-XiaoxiaoNeural",
    azureTtsRate: 0,
    azureTtsPitch: 0,
    azureTtsVoiceMap: {},
    // Google Cloud Chirp 3 HD
    chirp3TtsEndpoint: "https://texttospeech.googleapis.com",
    chirp3TtsApiKey: "",
    chirp3TtsLocale: "cmn-CN",
    chirp3TtsVoice: "Aoede",
    chirp3TtsSpeakingRate: 1.0,
    chirp3TtsVoiceMap: {},
    // 现实世界感知
    weatherCity: "",
    customNewsEndpoint: "",
    jamendoClientId: "",
    lastfmApiKey: "",
    // 播放配置
    preloadBlockCount: 3,
};

// 可用的 TTS 语音列表
export const TTS_VOICES = [
    { name: 'Aoede', desc: '女声 · 清澈温柔' },
    { name: 'Kore', desc: '女声 · 坚定专业' },
    { name: 'Leda', desc: '女声 · 年轻活泼' },
    { name: 'Despina', desc: '女声 · 温暖亲切' },
    { name: 'Gacrux', desc: '男声 · 成熟稳重' },
    { name: 'Charon', desc: '男声 · 专业播报' },
    { name: 'Puck', desc: '中性 · 活泼开朗' },
    { name: 'Sadachbia', desc: '男声 · 低沉有磁性' },
];

function sanitizeVoiceMap(raw: unknown): RoleVoiceMap {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return {};
    }
    const result: RoleVoiceMap = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) {
            result[k] = v.trim();
        }
    }
    return result;
}

/**
 * Get API settings from LocalStorage
 */
export function getSettings(): IApiSettings {
    if (typeof window === "undefined") {
        return DEFAULT_SETTINGS;
    }

    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (!stored) {
            return DEFAULT_SETTINGS;
        }

        const parsed = JSON.parse(stored) as Partial<IApiSettings>;
        return {
            endpoint: parsed.endpoint ?? DEFAULT_SETTINGS.endpoint,
            apiKey: parsed.apiKey ?? DEFAULT_SETTINGS.apiKey,
            modelName: parsed.modelName ?? DEFAULT_SETTINGS.modelName,
            apiType: parsed.apiType ?? DEFAULT_SETTINGS.apiType,
            gcpProject: parsed.gcpProject ?? DEFAULT_SETTINGS.gcpProject,
            gcpLocation: parsed.gcpLocation ?? DEFAULT_SETTINGS.gcpLocation,
            // Gemini TTS
            ttsProvider: parsed.ttsProvider ?? DEFAULT_SETTINGS.ttsProvider,
            ttsEndpoint: parsed.ttsEndpoint ?? DEFAULT_SETTINGS.ttsEndpoint,
            ttsApiKey: parsed.ttsApiKey ?? DEFAULT_SETTINGS.ttsApiKey,
            ttsModel: parsed.ttsModel ?? DEFAULT_SETTINGS.ttsModel,
            ttsVoice: parsed.ttsVoice ?? DEFAULT_SETTINGS.ttsVoice,
            ttsUseVertex: parsed.ttsUseVertex ?? DEFAULT_SETTINGS.ttsUseVertex,
            // Microsoft TTS
            msTtsEndpoint: parsed.msTtsEndpoint ?? DEFAULT_SETTINGS.msTtsEndpoint,
            msTtsVoice: parsed.msTtsVoice ?? DEFAULT_SETTINGS.msTtsVoice,
            msTtsVolume: parsed.msTtsVolume ?? DEFAULT_SETTINGS.msTtsVolume,
            msTtsRate: parsed.msTtsRate ?? DEFAULT_SETTINGS.msTtsRate,
            msTtsPitch: parsed.msTtsPitch ?? DEFAULT_SETTINGS.msTtsPitch,
            msTtsAuthKey: parsed.msTtsAuthKey ?? DEFAULT_SETTINGS.msTtsAuthKey,
            // OpenAI TTS
            openaiTtsEndpoint: parsed.openaiTtsEndpoint ?? DEFAULT_SETTINGS.openaiTtsEndpoint,
            openaiTtsApiKey: parsed.openaiTtsApiKey ?? DEFAULT_SETTINGS.openaiTtsApiKey,
            openaiTtsModel: parsed.openaiTtsModel ?? DEFAULT_SETTINGS.openaiTtsModel,
            openaiTtsVoice: parsed.openaiTtsVoice ?? DEFAULT_SETTINGS.openaiTtsVoice,
            openaiTtsSpeed: parsed.openaiTtsSpeed ?? DEFAULT_SETTINGS.openaiTtsSpeed,
            // Fish Audio TTS
            fishTtsEndpoint: parsed.fishTtsEndpoint ?? DEFAULT_SETTINGS.fishTtsEndpoint,
            fishTtsApiKey: parsed.fishTtsApiKey ?? DEFAULT_SETTINGS.fishTtsApiKey,
            fishTtsModel: parsed.fishTtsModel ?? DEFAULT_SETTINGS.fishTtsModel,
            fishTtsReferenceId: parsed.fishTtsReferenceId ?? DEFAULT_SETTINGS.fishTtsReferenceId,
            fishTtsLatency: parsed.fishTtsLatency ?? DEFAULT_SETTINGS.fishTtsLatency,
            // Azure Speech (F0 / Standard)
            azureTtsRegion: parsed.azureTtsRegion ?? DEFAULT_SETTINGS.azureTtsRegion,
            azureTtsApiKey: parsed.azureTtsApiKey ?? DEFAULT_SETTINGS.azureTtsApiKey,
            azureTtsEndpoint: parsed.azureTtsEndpoint ?? DEFAULT_SETTINGS.azureTtsEndpoint,
            azureTtsVoice: parsed.azureTtsVoice ?? DEFAULT_SETTINGS.azureTtsVoice,
            azureTtsRate: typeof parsed.azureTtsRate === 'number' && Number.isFinite(parsed.azureTtsRate)
                ? parsed.azureTtsRate
                : DEFAULT_SETTINGS.azureTtsRate,
            azureTtsPitch: typeof parsed.azureTtsPitch === 'number' && Number.isFinite(parsed.azureTtsPitch)
                ? parsed.azureTtsPitch
                : DEFAULT_SETTINGS.azureTtsPitch,
            azureTtsVoiceMap: sanitizeVoiceMap(parsed.azureTtsVoiceMap),
            // Google Cloud Chirp 3 HD
            chirp3TtsEndpoint: parsed.chirp3TtsEndpoint ?? DEFAULT_SETTINGS.chirp3TtsEndpoint,
            chirp3TtsApiKey: parsed.chirp3TtsApiKey ?? DEFAULT_SETTINGS.chirp3TtsApiKey,
            chirp3TtsLocale: parsed.chirp3TtsLocale ?? DEFAULT_SETTINGS.chirp3TtsLocale,
            chirp3TtsVoice: parsed.chirp3TtsVoice ?? DEFAULT_SETTINGS.chirp3TtsVoice,
            chirp3TtsSpeakingRate: typeof parsed.chirp3TtsSpeakingRate === 'number' && Number.isFinite(parsed.chirp3TtsSpeakingRate)
                ? parsed.chirp3TtsSpeakingRate
                : DEFAULT_SETTINGS.chirp3TtsSpeakingRate,
            chirp3TtsVoiceMap: sanitizeVoiceMap(parsed.chirp3TtsVoiceMap),
            // 现实世界感知
            weatherCity: parsed.weatherCity ?? DEFAULT_SETTINGS.weatherCity,
            customNewsEndpoint: parsed.customNewsEndpoint ?? DEFAULT_SETTINGS.customNewsEndpoint,
            jamendoClientId: typeof parsed.jamendoClientId === 'string' ? parsed.jamendoClientId.trim() : '',
            lastfmApiKey: typeof parsed.lastfmApiKey === 'string' ? parsed.lastfmApiKey.trim() : '',
            // 播放配置
            preloadBlockCount: parsed.preloadBlockCount ?? DEFAULT_SETTINGS.preloadBlockCount,
        };
    } catch (e) {
        console.error("Failed to parse settings:", e);
        return DEFAULT_SETTINGS;
    }
}

/**
 * Save API settings to LocalStorage
 */
export function saveSettings(settings: IApiSettings): void {
    if (typeof window === "undefined") {
        return;
    }

    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {
        console.error("Failed to save settings:", e);
    }
}

/**
 * Clear all settings from LocalStorage
 */
export function clearSettings(): void {
    if (typeof window === "undefined") {
        return;
    }

    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
        console.error("Failed to clear settings:", e);
    }
}

/**
 * Check if API settings are configured
 * For Gemini: only apiKey is required (uses default endpoint)
 * For OpenAI: both endpoint and apiKey are required
 * For Vertex AI: gcpProject and apiKey are required
 */
export function isConfigured(): boolean {
    const settings = getSettings();

    // 所有类型都需要 apiKey
    if (!settings.apiKey) {
        return false;
    }

    // OpenAI 需要 endpoint
    if (settings.apiType === 'openai' && !settings.endpoint) {
        return false;
    }

    // Vertex AI 需要 project 和 location
    if (settings.apiType === 'vertexai' && (!settings.gcpProject || !settings.gcpLocation)) {
        return false;
    }

    return true;
}
