/**
 * Station Types - GTA 多频道电台数据模型
 */

import { CastMember, ShowType } from '@features/content/lib/cast-system';

export type StationId = 'jazz' | 'nowhere' | 'news' | 'blues' | 'pop' | 'talk';

export type StationCategory = 'music' | 'news' | 'talk';

export type ShiftId = 'morning' | 'day' | 'evening' | 'night' | 'late_night';

export interface StationShift {
    id: ShiftId;
    label: string;
    /** [startHour, endHour)，支持跨午夜如 [22, 6] */
    hours: [number, number];
    /** 当班常驻 DJ 池；留空则沿用 CastDirector 动态选角 */
    residentPool: CastMember[];
    /** 当班语气与氛围引导 */
    tonePrompt: string;
    /** 1-10 能量区间，用于引导选曲节奏 */
    energyRange: [number, number];
    /** [talk%, music%] */
    talkMusicRatio: [number, number];
}

export interface StationMusicProfile {
    /** 覆盖曲风轮盘的细分流派维度 */
    genres: string[];
    eras: string[];
    regions: string[];
    moods: string[];
    /** 每小时大约播放歌曲数，用于动态计算歌手禁播时长 */
    songsPerHour: number;
    /** 按子流派分桶的已校验种子艺人池 */
    seedBuckets: Record<string, string[]>;
}

export interface StationConfig {
    id: StationId;
    frequency: string;
    name: string;
    tagline: string;
    accentColor: string;
    category: StationCategory;
    /** 允许的节目类型与权重；留空则沿用 CastDirector 全局默认权重 */
    allowedShowTypes?: Partial<Record<ShowType, number>>;
    shifts: StationShift[];
    musicProfile?: StationMusicProfile;
    /** 听众热线是否开启电话滤镜 */
    useCallInFilter?: boolean;
}
