import { getSettings } from '@shared/services/storage-service/settings';
import { MusicRequests, RequestBudget } from './music-requests';
import { artistKey } from './music-provider';

const requests = new MusicRequests(new RequestBudget([[2, 1000], [20, 60_000]]));

/** Last.fm 仅扩展候选艺人，结果必须经播放源二次检索并匹配艺人。 */
export async function similarArtists(artist: string, signal: AbortSignal, apiKey = getSettings().lastfmApiKey) {
    if (!apiKey || !artist.trim()) return [];
    const url = 'https://ws.audioscrobbler.com/2.0/?' + new URLSearchParams({
        method: 'artist.getSimilar', artist, api_key: apiKey, format: 'json', autocorrect: '1', limit: '12',
    });
    return await requests.get(url, raw => {
        const items = (raw as { similarartists?: { artist?: unknown[] } })?.similarartists?.artist;
        if (!Array.isArray(items)) return null;
        const names = new Map<string, string>();
        for (const item of items) {
            const name = (item as { name?: unknown })?.name;
            if (typeof name !== 'string' || !name.trim() || name.length > 100) continue;
            const key = artistKey(name);
            if (key && key !== artistKey(artist)) names.set(key, name.trim());
        }
        return [...names.values()];
    }, { signal, ttl: 60 * 60_000, timeoutMs: 2200 }) ?? [];
}
