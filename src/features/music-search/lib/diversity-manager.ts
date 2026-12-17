/**
 * 禁止列表管理 (v2) - 按电台隔离、动态禁播时长、LRU 软惩罚兜底 + 跨台 2h 曲目短窗
 */

import { artistKey, titleKey } from './music-provider';
import { getActiveStationId } from '@features/stations/lib/station-store';
import { getStation, getStationSeedPoolSize } from '@features/stations/lib/station-registry';
import { StationId } from '@features/stations/lib/station-types';

interface ProhibitedArtistEntry {
    artist: string;
    timestamp: number;
}

interface GlobalTrackEntry {
    title: string;
    timestamp: number;
}

const LEGACY_V1_KEY = 'radio_nowhere_prohibited_artists_v1';
const V2_KEY_PREFIX = 'radio_nowhere_prohibited_v2:';
const GLOBAL_TRACKS_KEY = 'radio_nowhere_global_recent_tracks_v2';

const DEFAULT_BAN_MS = 24 * 60 * 60 * 1000; // 无种子池的自由电台默认 24 小时
const GLOBAL_TRACK_WINDOW_MS = 2 * 60 * 60 * 1000; // 跨台同曲 2 小时短窗
const MIN_BAN_HOURS = 2;
const MAX_BAN_HOURS = 24;

// 内存缓存：stationId -> 条目列表
const stationEntries = new Map<StationId, ProhibitedArtistEntry[]>();
const initializedStations = new Set<StationId>();
let globalTracks: GlobalTrackEntry[] = [];
let globalTracksInitialized = false;

function isBrowser(): boolean {
    return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function resolveStationId(stationId?: StationId): StationId {
    return stationId ?? getActiveStationId();
}

/**
 * 动态计算某电台的歌手禁播时长（毫秒）
 * 公式：clamp((poolSize / songsPerHour) * 0.6, 2, 24) 小时
 * 无种子池的电台（如 404.2）保持 24 小时
 */
export function computeDynamicBanHours(poolSize: number, songsPerHour: number): number {
    if (poolSize <= 0 || songsPerHour <= 0) return MAX_BAN_HOURS;
    const raw = (poolSize / songsPerHour) * 0.6;
    return Math.max(MIN_BAN_HOURS, Math.min(MAX_BAN_HOURS, Number(raw.toFixed(2))));
}

export function getBanDurationMs(stationId?: StationId): number {
    const resolved = resolveStationId(stationId);
    const station = getStation(resolved);
    if (!station.musicProfile) return DEFAULT_BAN_MS;

    const poolSize = getStationSeedPoolSize(station);
    const hours = computeDynamicBanHours(poolSize, station.musicProfile.songsPerHour);
    return hours * 60 * 60 * 1000;
}

function normalizeEntries(raw: unknown): ProhibitedArtistEntry[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map(item => {
            const artist = typeof item?.artist === 'string' ? item.artist.trim() : '';
            const timestamp = Number(item?.timestamp);
            if (!artist || !Number.isFinite(timestamp)) return null;
            return { artist, timestamp };
        })
        .filter((entry): entry is ProhibitedArtistEntry => Boolean(entry));
}

function getStorageKey(stationId: StationId): string {
    return `${V2_KEY_PREFIX}${stationId}`;
}

function saveStationStorage(stationId: StationId): void {
    if (!isBrowser()) return;
    try {
        localStorage.setItem(getStorageKey(stationId), JSON.stringify(stationEntries.get(stationId) || []));
    } catch (error) {
        console.warn('[DiversityManager] Failed to save prohibited artists:', error);
    }
}

function ensureStationInitialized(stationId: StationId): ProhibitedArtistEntry[] {
    if (initializedStations.has(stationId)) {
        return stationEntries.get(stationId) || [];
    }

    let entries: ProhibitedArtistEntry[] = [];
    if (isBrowser()) {
        try {
            const rawV2 = localStorage.getItem(getStorageKey(stationId));
            if (rawV2) {
                entries = normalizeEntries(JSON.parse(rawV2));
            } else if (stationId === 'nowhere') {
                // v1 -> v2 一次性迁移：旧全局数据迁入 nowhere 电台
                const rawV1 = localStorage.getItem(LEGACY_V1_KEY);
                if (rawV1) {
                    entries = normalizeEntries(JSON.parse(rawV1));
                    localStorage.setItem(getStorageKey('nowhere'), JSON.stringify(entries));
                    localStorage.removeItem(LEGACY_V1_KEY);
                }
            }
        } catch (error) {
            console.warn('[DiversityManager] Failed to load prohibited artists:', error);
            entries = [];
        }
    }

    stationEntries.set(stationId, entries);
    initializedStations.add(stationId);
    return entries;
}

/**
 * 手动重新从 localStorage 加载指定电台的禁止列表
 */
export function loadProhibitedArtists(stationId?: StationId): void {
    const resolved = resolveStationId(stationId);
    initializedStations.delete(resolved);
    ensureStationInitialized(resolved);
}

export function saveProhibitedArtists(stationId?: StationId): void {
    const resolved = resolveStationId(stationId);
    ensureStationInitialized(resolved);
    saveStationStorage(resolved);
}

/**
 * 获取当前处于禁播窗口内的歌手名单（保留历史记录供 LRU 软惩罚查询，仅按动态窗口判定是否禁播）
 */
export function getProhibitedArtists(stationId?: StationId): string[] {
    const resolved = resolveStationId(stationId);
    const entries = ensureStationInitialized(resolved);
    const cutoff = Date.now() - getBanDurationMs(resolved);

    return entries
        .filter(entry => entry.timestamp > cutoff)
        .map(entry => entry.artist);
}

/**
 * 获取某歌手在该电台上次播放的时间戳（未播过返回 0，供 LRU 软惩罚排序）
 */
export function getArtistLastPlayedAt(artist: string, stationId?: StationId): number {
    const resolved = resolveStationId(stationId);
    const entries = ensureStationInitialized(resolved);
    const lower = artistKey(artist);
    const found = entries.find(e => artistKey(e.artist) === lower);
    return found ? found.timestamp : 0;
}

/**
 * 记录已使用的歌手（更新其最近播放时间戳）
 */
export function addProhibitedArtist(artist: string, stationId?: StationId): void {
    const resolved = resolveStationId(stationId);
    const entries = ensureStationInitialized(resolved);

    const normalizedArtist = artist.trim();
    if (!normalizedArtist) return;

    const now = Date.now();
    const existing = entries.find(entry => artistKey(entry.artist) === artistKey(normalizedArtist));
    if (existing) {
        existing.timestamp = now;
    } else {
        entries.push({ artist: normalizedArtist, timestamp: now });
    }

    // 保留最多 200 条历史时间戳用于 LRU，避免无限增长
    if (entries.length > 200) {
        entries.sort((a, b) => a.timestamp - b.timestamp);
        entries.splice(0, entries.length - 200);
    }

    stationEntries.set(resolved, entries);
    saveStationStorage(resolved);
}

export function addProhibitedArtists(artists: string[], stationId?: StationId): void {
    artists.forEach(artist => addProhibitedArtist(artist, stationId));
}

export function isArtistProhibited(artist: string, stationId?: StationId): boolean {
    const prohibited = getProhibitedArtists(stationId);
    const lower = artistKey(artist);
    return prohibited.some(item => artistKey(item) === lower);
}

// ================== 跨台 2 小时同曲短窗 ==================

function ensureGlobalTracks(): GlobalTrackEntry[] {
    if (globalTracksInitialized) return globalTracks;
    globalTracksInitialized = true;

    if (isBrowser()) {
        try {
            const raw = localStorage.getItem(GLOBAL_TRACKS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    globalTracks = parsed.filter(
                        (e): e is GlobalTrackEntry =>
                            typeof e?.title === 'string' && Number.isFinite(Number(e?.timestamp))
                    );
                }
            }
        } catch {
            globalTracks = [];
        }
    }
    return globalTracks;
}

function saveGlobalTracks(): void {
    if (!isBrowser()) return;
    try {
        localStorage.setItem(GLOBAL_TRACKS_KEY, JSON.stringify(globalTracks));
    } catch {
        // ignore
    }
}

export function recordGlobalTrack(title: string): void {
    const trimmed = title.trim();
    if (!trimmed) return;
    const cutoff = Date.now() - GLOBAL_TRACK_WINDOW_MS;
    globalTracks = ensureGlobalTracks().filter(t => t.timestamp > cutoff);
    const lower = titleKey(trimmed);
    const existing = globalTracks.find(t => titleKey(t.title) === lower);
    if (existing) {
        existing.timestamp = Date.now();
    } else {
        globalTracks.push({ title: trimmed, timestamp: Date.now() });
    }
    saveGlobalTracks();
}

export function isTrackRecentlyPlayedGlobally(title: string): boolean {
    const trimmed = title.trim().toLowerCase();
    if (!trimmed) return false;
    const cutoff = Date.now() - GLOBAL_TRACK_WINDOW_MS;
    const active = ensureGlobalTracks().filter(t => t.timestamp > cutoff);
    const key = titleKey(trimmed);
    return active.some(t => titleKey(t.title) === key);
}

// ================== 多样性分析 ==================

export function analyzeDiversity(artists: string[], stationId?: StationId): {
    score: number;
    feedback: string[];
    violations: string[];
} {
    const prohibited = getProhibitedArtists(stationId);

    const violations = artists.filter(artist =>
        prohibited.some(item => item.toLowerCase() === artist.toLowerCase())
    );

    const feedback: string[] = [];
    let score = 0;

    const uniqueArtists = new Set(artists.map(artist => artist.toLowerCase()));
    const uniquenessRatio = artists.length > 0 ? uniqueArtists.size / artists.length : 0;
    if (uniquenessRatio === 1) {
        score += 40;
        feedback.push('✓ 歌手唯一性完美（每个歌手仅一次）');
    } else {
        score += Math.floor(uniquenessRatio * 40);
        feedback.push(`✗ 歌手重复：${((1 - uniquenessRatio) * 100) | 0}% 重复率`);
    }

    const hasChineseSingers = artists.some(artist => /[\u4E00-\u9FA5]/.test(artist));
    const hasEnglishSingers = artists.some(artist => /[a-zA-Z\s]/.test(artist));
    if (hasChineseSingers && hasEnglishSingers) {
        score += 30;
        feedback.push('✓ 语言多样性：中英混搭');
    } else {
        feedback.push('✗ 语言单一');
    }

    if (uniqueArtists.size >= 3) {
        score += 20;
        feedback.push(`✓ 歌手数量充足：${uniqueArtists.size}个不同歌手`);
    } else {
        feedback.push(`✗ 歌手数量过少：仅${uniqueArtists.size}个`);
    }

    if (violations.length === 0) {
        score += 10;
        feedback.push('✓ 禁止列表：完全遵守');
    } else {
        feedback.push(`❌ 禁止列表违反：${violations.join(', ')}`);
        score = 0;
    }

    return { score, feedback, violations };
}

/**
 * 清空指定电台（或全部）禁止列表
 */
export function clearProhibitedArtists(stationId?: StationId): void {
    if (stationId) {
        stationEntries.set(stationId, []);
        initializedStations.add(stationId);
        saveStationStorage(stationId);
        return;
    }

    const resolved = resolveStationId();
    stationEntries.set(resolved, []);
    initializedStations.add(resolved);
    saveStationStorage(resolved);
}

/**
 * 重置全部内存缓存（仅用于测试）
 */
export function resetAllDiversityState(): void {
    stationEntries.clear();
    initializedStations.clear();
    globalTracks = [];
    globalTracksInitialized = false;
}
