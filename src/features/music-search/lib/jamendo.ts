import { LruCache } from '@shared/utils/lru-cache';
import { getSettings } from '@shared/services/storage-service/settings';
import { mediaUrl, type MusicProvider, type MusicTrack } from './music-provider';
import { reportSource } from './source-health';
import { MusicRequests, RequestBudget } from './music-requests';

const requests = new MusicRequests(new RequestBudget([[4, 1000], [30, 60_000]]));
const streams = new LruCache<string, { url: string; until: number }>(100);
const ttl = 5 * 60_000;

function parseTracks(raw: unknown) {
    const data = raw as { headers?: { status?: string }; results?: unknown[] };
    if (data?.headers?.status !== 'success' || !Array.isArray(data.results)) return null;
    return data.results.flatMap(row => {
        const item = row as Record<string, unknown>;
        const url = mediaUrl(item?.audio); // 仅使用在线播放字段，绝不使用 audiodownload。
        const id = String(item?.id ?? '');
        const license = mediaUrl(item?.license_ccurl)?.replace(/^http:/, 'https:');
        if (!url || !/^\d+$/.test(id) || typeof item.name !== 'string' || !item.name.trim()
            || typeof item.artist_name !== 'string' || !item.artist_name.trim()
            || !license || !/^https:\/\/creativecommons\.org\/licenses\/by(?:-nc)?(?:-sa)?\//i.test(license)) return [];
        const track: MusicTrack = {
            source: 'jamendo', id, name: item.name.trim(), artist: [item.artist_name.trim()],
            album: typeof item.album_name === 'string' ? item.album_name : '',
            duration: Number(item.duration) || undefined, picId: '', lyricId: '',
            coverUrl: mediaUrl(item.image) ?? mediaUrl(item.album_image), licenseUrl: license,
        };
        return [{ track, url }];
    });
}

async function query(clientId: string, params: Record<string, string>, signal?: AbortSignal, refresh = false) {
    if (!clientId) return [];
    const url = 'https://api.jamendo.com/v3.0/tracks/?' + new URLSearchParams({
        client_id: clientId, format: 'json', audioformat: 'mp32', ccnd: 'false', ...params,
    });
    const results = await requests.get(url, parseTracks, { signal, refresh, timeoutMs: 3000, ttl });
    if (!results || signal?.aborted) return [];
    for (const { track, url } of results) {
        streams.set(clientId + '/' + track.id, { url, until: Date.now() + ttl });
    }
    return [...results];
}

export const jamendo: MusicProvider = {
    source: 'jamendo',
    async search(keyword, count, page, signal) {
        const results = await query(getSettings().jamendoClientId, {
            search: keyword, limit: String(count), offset: String((page - 1) * count),
        }, signal);
        return results.map(r => r.track);
    },
    async resolve(id, signal, refresh) {
        const { jamendoClientId } = getSettings();
        if (!jamendoClientId || signal?.aborted) return null;
        const key = jamendoClientId + '/' + id;
        if (refresh) streams.delete(key);
        const cached = streams.get(key);
        if (cached && cached.until > Date.now()) return cached.url;
        const rows = await query(jamendoClientId, { id }, signal, refresh);
        return rows.find(r => r.track.id === id)?.url ?? null;
    },
};

export async function discoverJamendo(tags: string, seconds: number, signal: AbortSignal) {
    const started = Date.now();
    const matches = await query(getSettings().jamendoClientId, {
        tags, durationbetween: seconds + '_900', groupby: 'artist_id', limit: '20', order: 'popularity_month',
    }, signal);
    if (!signal.aborted) reportSource('jamendo', 'search', matches.length > 0, started);
    return matches;
}

export async function testJamendo(clientId: string, signal: AbortSignal) {
    return (await query(clientId, { tags: 'jazz', limit: '5' }, signal, true)).length > 0;
}
