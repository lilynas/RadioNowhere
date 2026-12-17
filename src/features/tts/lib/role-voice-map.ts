/**
 * Independent Multi-Role Voice Mapping Registry
 *
 * 为不同 TTS 渠道提供独立的多角色音色槽位定义与优先级解析：
 * 1. 用户在该渠道下自定义的角色覆盖 (voiceMap[roleName] / voiceMap[slotKey] / voiceMap[speaker])
 * 2. 渠道内建的 30 角色默认音色映射（覆盖全部 12 位常驻 DJ/热线 + 动态嘉宾）
 * 3. 渠道默认兜底音色
 */

import type { RoleVoiceMap } from '@shared/services/storage-service/settings';

export interface ResidentRoleSlot {
    /** 规范槽位键（与 station-registry 中常驻角色的内置 voiceName 对齐） */
    key: string;
    /** 角色显示名称 */
    roleName: string;
    /** 所属频道与身份描述 */
    stationLabel: string;
    /** 性别 */
    gender: 'male' | 'female' | 'neutral';
    /** 默认 Azure Speech 音色 ShortName */
    defaultAzureVoice: string;
    /** 默认 Google Chirp 3 HD 音色星名（不含 locale 前缀） */
    defaultChirp3Voice: string;
}

/**
 * 12 个常驻主持人 / 热线听众 / 报时员的独立音色槽位
 * 每个角色在 Azure 和 Chirp 3 HD 下默认均拥有互不重复的独立声音
 */
export const RESIDENT_ROLE_SLOTS: readonly ResidentRoleSlot[] = [
    {
        key: 'Rasalgethi',
        roleName: '阿哲',
        stationLabel: 'FM 104.5 城市夜话 · 主咖',
        gender: 'male',
        defaultAzureVoice: 'zh-CN-YunxiNeural',
        defaultChirp3Voice: 'Rasalgethi',
    },
    {
        key: 'Laomedeia',
        roleName: '小鱼',
        stationLabel: 'FM 104.5 城市夜话 · 搭档',
        gender: 'female',
        defaultAzureVoice: 'zh-CN-XiaoxiaoNeural',
        defaultChirp3Voice: 'Laomedeia',
    },
    {
        key: 'Iapetus',
        roleName: '热线听众',
        stationLabel: 'FM 104.5 城市夜话 · 来电',
        gender: 'male',
        defaultAzureVoice: 'zh-CN-YunjianNeural',
        defaultChirp3Voice: 'Iapetus',
    },
    {
        key: 'Despina',
        roleName: '禾苗',
        stationLabel: 'FM 404.2 无处电台 · 主播',
        gender: 'female',
        defaultAzureVoice: 'zh-CN-XiaochenNeural',
        defaultChirp3Voice: 'Despina',
    },
    {
        key: 'Achird',
        roleName: '北河',
        stationLabel: 'FM 404.2 无处电台 · 主播',
        gender: 'male',
        defaultAzureVoice: 'zh-CN-YunyeNeural',
        defaultChirp3Voice: 'Achird',
    },
    {
        key: 'Gacrux',
        roleName: '老陆',
        stationLabel: 'FM 94.7 爵士台 · 日间',
        gender: 'male',
        defaultAzureVoice: 'zh-CN-YunzeNeural',
        defaultChirp3Voice: 'Gacrux',
    },
    {
        key: 'Aoede',
        roleName: '苏晚',
        stationLabel: 'FM 94.7 爵士台 · 深夜',
        gender: 'female',
        defaultAzureVoice: 'zh-CN-XiaohanNeural',
        defaultChirp3Voice: 'Aoede',
    },
    {
        key: 'Sadachbia',
        roleName: '老雷',
        stationLabel: 'FM 98.3 公路蓝调 · 主播',
        gender: 'male',
        defaultAzureVoice: 'zh-CN-YunfengNeural',
        defaultChirp3Voice: 'Sadachbia',
    },
    {
        key: 'Leda',
        roleName: 'Momo',
        stationLabel: 'FM 100.7 复古流行 · 日间',
        gender: 'female',
        defaultAzureVoice: 'zh-CN-XiaoyiNeural',
        defaultChirp3Voice: 'Leda',
    },
    {
        key: 'Puck',
        roleName: '阿K',
        stationLabel: 'FM 100.7 复古流行 · 夜游',
        gender: 'neutral',
        defaultAzureVoice: 'zh-CN-YunhaoNeural',
        defaultChirp3Voice: 'Puck',
    },
    {
        key: 'Charon',
        roleName: '林致',
        stationLabel: 'AM 720 资讯台 · 日间',
        gender: 'male',
        defaultAzureVoice: 'zh-CN-YunyangNeural',
        defaultChirp3Voice: 'Charon',
    },
    {
        key: 'Kore',
        roleName: '沈静',
        stationLabel: 'AM 720 资讯台 · 晚间/报时',
        gender: 'female',
        defaultAzureVoice: 'zh-CN-XiaozhenNeural',
        defaultChirp3Voice: 'Kore',
    },
] as const;

const ROLE_NAME_TO_SLOT_KEY = new Map<string, string>(
    RESIDENT_ROLE_SLOTS.map(slot => [slot.roleName, slot.key])
);

export interface RoleVoiceLookupParams {
    voiceMap?: RoleVoiceMap;
    requestedVoice?: string;
    speaker?: string;
    roleName?: string;
}

/**
 * 按优先级在独立的角色音色映射表中查找用户自定义覆盖：
 * 1. roleName（如 "阿哲"）
 * 2. roleName 对应的常驻槽位 key（如 "Rasalgethi"）
 * 3. requestedVoice（如 "Rasalgethi"）
 * 4. speaker（如 "announcer" / "guest" / "host1"）
 */
export function lookupCustomRoleVoice(params: RoleVoiceLookupParams): string | undefined {
    const map = params.voiceMap;
    if (!map) return undefined;

    const candidates: Array<string | undefined> = [
        params.roleName?.trim(),
        params.roleName ? ROLE_NAME_TO_SLOT_KEY.get(params.roleName.trim()) : undefined,
        params.requestedVoice?.trim(),
        params.speaker?.trim(),
    ];

    for (const key of candidates) {
        if (!key) continue;
        const mapped = map[key]?.trim();
        if (mapped) {
            return mapped;
        }
    }

    return undefined;
}
