/**
 * Station Feedback Store - 按电台记录“喜欢 / 切歌”偏好权重
 * 权重系数限制在 [0.3, 2.0]，用于动态调节 music-discovery 的桶权重和艺人权重
 */

import { StationId } from './station-types';

interface StationFeedbackData {
    buckets: Record<string, number>;
    artists: Record<string, number>;
}

const KEY_PREFIX = 'radio_nowhere_feedback_v1:';
const MIN_MULTIPLIER = 0.3;
const MAX_MULTIPLIER = 2.0;

const cache = new Map<StationId, StationFeedbackData>();

function isBrowser(): boolean {
    return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function load(stationId: StationId): StationFeedbackData {
    const existing = cache.get(stationId);
    if (existing) return existing;

    let data: StationFeedbackData = { buckets: {}, artists: {} };
    if (isBrowser()) {
        try {
            const raw = localStorage.getItem(`${KEY_PREFIX}${stationId}`);
            if (raw) {
                const parsed = JSON.parse(raw) as Partial<StationFeedbackData>;
                data = {
                    buckets: parsed.buckets && typeof parsed.buckets === 'object' ? parsed.buckets : {},
                    artists: parsed.artists && typeof parsed.artists === 'object' ? parsed.artists : {},
                };
            }
        } catch {
            data = { buckets: {}, artists: {} };
        }
    }
    cache.set(stationId, data);
    return data;
}

function save(stationId: StationId): void {
    if (!isBrowser()) return;
    const data = cache.get(stationId);
    if (!data) return;
    try {
        localStorage.setItem(`${KEY_PREFIX}${stationId}`, JSON.stringify(data));
    } catch {
        // ignore quota errors
    }
}

function clampMultiplier(score: number): number {
    // score 每次 +1 -> +0.25，每次 -1 -> -0.25，钳制在 [0.3, 2.0]
    const raw = 1 + score * 0.25;
    return Math.max(MIN_MULTIPLIER, Math.min(MAX_MULTIPLIER, Number(raw.toFixed(2))));
}

/**
 * 记录一次正负反馈（delta: +1 喜欢, -1 切歌/不喜欢）
 */
export function recordStationFeedback(
    stationId: StationId,
    payload: { artist?: string; bucket?: string; delta: 1 | -1 }
): void {
    const data = load(stationId);
    if (payload.artist?.trim()) {
        const key = payload.artist.trim().toLowerCase();
        data.artists[key] = Math.max(-4, Math.min(4, (data.artists[key] || 0) + payload.delta));
    }
    if (payload.bucket?.trim()) {
        const key = payload.bucket.trim();
        data.buckets[key] = Math.max(-4, Math.min(4, (data.buckets[key] || 0) + payload.delta));
    }
    save(stationId);
}

export function getBucketPreferenceMultiplier(stationId: StationId, bucket: string): number {
    const data = load(stationId);
    return clampMultiplier(data.buckets[bucket] || 0);
}

export function getArtistPreferenceMultiplier(stationId: StationId, artist: string): number {
    const data = load(stationId);
    return clampMultiplier(data.artists[artist.trim().toLowerCase()] || 0);
}

export function clearStationFeedback(stationId?: StationId): void {
    if (stationId) {
        cache.delete(stationId);
        if (isBrowser()) localStorage.removeItem(`${KEY_PREFIX}${stationId}`);
        return;
    }
    for (const id of cache.keys()) {
        if (isBrowser()) localStorage.removeItem(`${KEY_PREFIX}${id}`);
    }
    cache.clear();
}
