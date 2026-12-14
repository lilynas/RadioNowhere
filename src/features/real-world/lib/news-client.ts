/**
 * News Client - 客户端对接 /api/news + 按台记录已播新闻 ID（24 小时防复读）
 */

import { getSettings } from '@shared/services/storage-service/settings';
import { getActiveStationId } from '@features/stations/lib/station-store';
import { StationId } from '@features/stations/lib/station-types';
import { NewsCategory, NewsItem } from './rss-parser';

interface BroadcastedEntry {
    id: string;
    timestamp: number;
}

const BROADCASTED_KEY_PREFIX = 'radio_nowhere_broadcasted_news_v1:';
const BROADCASTED_TTL_MS = 24 * 60 * 60 * 1000;

function isBrowser(): boolean {
    return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function loadBroadcasted(stationId: StationId): BroadcastedEntry[] {
    if (!isBrowser()) return [];
    try {
        const raw = localStorage.getItem(`${BROADCASTED_KEY_PREFIX}${stationId}`);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        const cutoff = Date.now() - BROADCASTED_TTL_MS;
        return parsed.filter(
            (e): e is BroadcastedEntry =>
                typeof e?.id === 'string' && Number(e?.timestamp) > cutoff
        );
    } catch {
        return [];
    }
}

function saveBroadcasted(stationId: StationId, entries: BroadcastedEntry[]): void {
    if (!isBrowser()) return;
    try {
        localStorage.setItem(`${BROADCASTED_KEY_PREFIX}${stationId}`, JSON.stringify(entries.slice(-150)));
    } catch {
        // ignore quota
    }
}

export function markNewsBroadcasted(ids: string[], stationId?: StationId): void {
    const resolved = stationId ?? getActiveStationId();
    const existing = loadBroadcasted(resolved);
    const existingSet = new Set(existing.map(e => e.id));
    const now = Date.now();
    for (const id of ids) {
        if (id && !existingSet.has(id)) {
            existing.push({ id, timestamp: now });
            existingSet.add(id);
        }
    }
    saveBroadcasted(resolved, existing);
}

export function filterUnbroadcastedNews(items: NewsItem[], stationId?: StationId): NewsItem[] {
    const resolved = stationId ?? getActiveStationId();
    const broadcastedIds = new Set(loadBroadcasted(resolved).map(e => e.id));
    return items.filter(item => !broadcastedIds.has(item.id));
}

export interface FetchNewsResult {
    items: NewsItem[];
    sources: string[];
    fetchedAt: string;
}

/**
 * 从服务端 /api/news 获取实时聚合新闻
 */
export async function fetchNewsroomItems(options?: {
    category?: NewsCategory | 'all';
    limit?: number;
    excludeBroadcasted?: boolean;
    stationId?: StationId;
}): Promise<FetchNewsResult> {
    const category = options?.category ?? 'all';
    const limit = options?.limit ?? 15;
    const settings = getSettings();

    const params = new URLSearchParams();
    params.set('category', category);
    params.set('limit', String(Math.min(40, limit * 2)));
    if (settings.customNewsEndpoint?.trim()) {
        params.set('customUrl', settings.customNewsEndpoint.trim());
    }

    try {
        const res = await fetch(`/api/news?${params.toString()}`);
        if (!res.ok) {
            return { items: [], sources: [], fetchedAt: new Date().toISOString() };
        }
        const data = (await res.json()) as {
            success?: boolean;
            items?: NewsItem[];
            sources?: string[];
            fetchedAt?: string;
        };
        let items = Array.isArray(data.items) ? data.items : [];

        if (options?.excludeBroadcasted) {
            const fresh = filterUnbroadcastedNews(items, options.stationId);
            // 若当日新闻已全部播完，退回最新几条避免空手而归
            items = fresh.length > 0 ? fresh : items;
        }

        return {
            items: items.slice(0, limit),
            sources: data.sources || [],
            fetchedAt: data.fetchedAt || new Date().toISOString(),
        };
    } catch {
        return { items: [], sources: [], fetchedAt: new Date().toISOString() };
    }
}
