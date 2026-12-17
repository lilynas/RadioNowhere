/**
 * Show History (v2) - 按电台隔离的节目与歌曲历史记录
 * 支持 v1 旧数据自动迁移至 nowhere 电台
 */

import { titleKey } from '@features/music-search/lib/music-provider';
import { HISTORY } from '@shared/utils/constants';
import { getActiveStationId } from '@features/stations/lib/station-store';
import { StationId } from '@features/stations/lib/station-types';
import { recordGlobalTrack, isTrackRecentlyPlayedGlobally } from '@features/music-search/lib/diversity-manager';

// ================== Types ==================

export interface ShowRecord {
    timestamp: number;
    concept: string;
    style: string;
    hosts: string[];
    angle?: string;
}

export interface SongRecord {
    title: string;
    artist?: string;
    bucket?: string;
    timestamp: number;
}

export interface ShowHistory {
    recentShows: ShowRecord[];
    recentSongs: SongRecord[];
    lastBreakTime: number;
}

// ================== Constants ==================

const LEGACY_V1_KEY = 'nowhere_fm_history';
const V2_KEY_PREFIX = 'nowhere_fm_history_v2:';
const HISTORY_DURATION_MS = HISTORY.EXPIRY_HOURS * 60 * 60 * 1000;
const MAX_RECENT_SHOWS = HISTORY.MAX_RECENT_SHOWS;
const MAX_RECENT_SONGS = HISTORY.MAX_RECENT_SONGS;

// ================== Per-Station Storage ==================

const histories = new Map<StationId, ShowHistory>();

function isBrowser(): boolean {
    return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function resolveStationId(stationId?: StationId): StationId {
    return stationId ?? getActiveStationId();
}

function getStorageKey(stationId: StationId): string {
    return `${V2_KEY_PREFIX}${stationId}`;
}

function getEmptyHistory(): ShowHistory {
    return {
        recentShows: [],
        recentSongs: [],
        lastBreakTime: 0
    };
}

function parseStoredHistory(raw: string): ShowHistory {
    const parsed = JSON.parse(raw) as ShowHistory;
    if (!Array.isArray(parsed.recentShows)) parsed.recentShows = [];
    if (!Array.isArray(parsed.recentSongs)) parsed.recentSongs = [];
    if (parsed.recentSongs.length > 0 && typeof parsed.recentSongs[0] === 'string') {
        parsed.recentSongs = (parsed.recentSongs as unknown as string[]).map(title => ({
            title,
            timestamp: Date.now()
        }));
    }
    return parsed;
}

function loadStationHistory(stationId: StationId): ShowHistory {
    const cached = histories.get(stationId);
    if (cached) return cached;

    let loaded = getEmptyHistory();
    if (isBrowser()) {
        try {
            const rawV2 = localStorage.getItem(getStorageKey(stationId));
            if (rawV2) {
                loaded = parseStoredHistory(rawV2);
            } else if (stationId === 'nowhere') {
                const rawV1 = localStorage.getItem(LEGACY_V1_KEY);
                if (rawV1) {
                    loaded = parseStoredHistory(rawV1);
                    localStorage.setItem(getStorageKey('nowhere'), JSON.stringify(loaded));
                    localStorage.removeItem(LEGACY_V1_KEY);
                }
            }
        } catch (e) {
            console.warn('[ShowHistory] Failed to load from localStorage:', e);
        }
    }

    histories.set(stationId, loaded);
    return loaded;
}

function saveStationHistory(stationId: StationId): void {
    if (!isBrowser()) return;
    const h = histories.get(stationId);
    if (!h) return;
    try {
        localStorage.setItem(getStorageKey(stationId), JSON.stringify(h));
    } catch (e) {
        console.warn('[ShowHistory] Failed to save to localStorage:', e);
    }
}

function cleanupHistory(stationId: StationId): ShowHistory {
    const h = loadStationHistory(stationId);
    const cutoff = Date.now() - HISTORY_DURATION_MS;
    h.recentShows = h.recentShows.filter(s => s.timestamp > cutoff);
    h.recentSongs = h.recentSongs.filter(s => s.timestamp > cutoff);
    return h;
}

// ================== Core Functions ==================

export function recordShow(
    concept: string,
    style: string,
    hosts: string[] = [],
    stationId?: StationId,
    angle?: string
): void {
    const resolved = resolveStationId(stationId);
    const h = cleanupHistory(resolved);

    h.recentShows.push({
        timestamp: Date.now(),
        concept,
        style,
        hosts,
        angle
    });

    if (h.recentShows.length > MAX_RECENT_SHOWS) {
        h.recentShows = h.recentShows.slice(-MAX_RECENT_SHOWS);
    }

    saveStationHistory(resolved);
}

export function recordSong(
    songTitle: string,
    artist?: string,
    stationId?: StationId,
    bucket?: string
): void {
    const resolved = resolveStationId(stationId);
    const h = cleanupHistory(resolved);

    const exists = h.recentSongs.some(
        s => titleKey(s.title) === titleKey(songTitle)
    );

    if (!exists) {
        h.recentSongs.push({
            title: songTitle,
            artist,
            bucket,
            timestamp: Date.now()
        });
    }

    if (h.recentSongs.length > MAX_RECENT_SONGS) {
        h.recentSongs = h.recentSongs.slice(-MAX_RECENT_SONGS);
    }

    saveStationHistory(resolved);
    // 同步写入跨台 2 小时同曲短窗
    recordGlobalTrack(songTitle);
}

export function recordBreak(stationId?: StationId): void {
    const resolved = resolveStationId(stationId);
    const h = loadStationHistory(resolved);
    h.lastBreakTime = Date.now();
    saveStationHistory(resolved);
}

export function isDuplicateConcept(concept: string, stationId?: StationId): boolean {
    const resolved = resolveStationId(stationId);
    const h = cleanupHistory(resolved);
    const cutoff = Date.now() - HISTORY.DUPLICATE_CHECK_HOURS * 60 * 60 * 1000;
    const lower = concept.toLowerCase();

    return h.recentShows.some(show =>
        show.timestamp > cutoff && (
            show.concept.toLowerCase().includes(lower) ||
            lower.includes(show.concept.toLowerCase())
        )
    );
}

export function isSongPlayed(songTitle: string, stationId?: StationId): boolean {
    if (isTrackRecentlyPlayedGlobally(songTitle)) {
        return true;
    }

    const resolved = resolveStationId(stationId);
    const h = cleanupHistory(resolved);
    const key = titleKey(songTitle);
    return h.recentSongs.some(song => titleKey(song.title) === key);
}

export function getRecentConcepts(stationId?: StationId): string[] {
    const resolved = resolveStationId(stationId);
    const h = cleanupHistory(resolved);
    return h.recentShows.map(s => s.concept);
}

export function getRecentSongs(stationId?: StationId): string[] {
    const resolved = resolveStationId(stationId);
    const h = cleanupHistory(resolved);
    return h.recentSongs.map(s => s.title);
}

export function getHistory(stationId?: StationId): ShowHistory {
    const resolved = resolveStationId(stationId);
    return cleanupHistory(resolved);
}

export function resetHistory(stationId?: StationId): void {
    const resolved = resolveStationId(stationId);
    histories.set(resolved, getEmptyHistory());
    saveStationHistory(resolved);
}
