import { mediaUrl, type Lyrics, type MusicProvider, type MusicTrack } from './music-provider';
import { MusicRequests, RequestBudget } from './music-requests';

// https://music-api.gdstudio.xyz/api.php (2026-12-12) 所有 GD 来源和操作共用配额。
const requests = new MusicRequests(new RequestBudget([[5, 10_000], [10, 60_000]]));
const api = (params: Record<string, string>) =>
    'https://music-api.gdstudio.xyz/api.php?' + new URLSearchParams(params);

function id(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function parseSearch(raw: unknown, source: string): MusicTrack[] | null {
    if (!Array.isArray(raw)) return null;
    return raw.flatMap(item => {
        if (!id(item?.id) || typeof item.name !== 'string' || !item.name.trim() || !Array.isArray(item.artist)) return [];
        const artist = item.artist.filter((a: unknown) => typeof a === 'string' && a.trim());
        if (!artist.length) return [];
        return [{
            source, id: id(item.id), name: item.name.trim(), artist,
            album: typeof item.album === 'string' ? item.album : '',
            picId: id(item.pic_id), lyricId: id(item.lyric_id),
        }];
    });
}

function parseUrl(raw: unknown): string | null {
    return mediaUrl((raw as { url?: unknown })?.url) ?? null;
}

async function searchGD(keyword: string, count: number, page: number, source: string, signal?: AbortSignal) {
    const url = api({ types: 'search', source, name: keyword, count: String(count), pages: String(page) });
    return await requests.get(url, raw => parseSearch(raw, source), {
        signal, waitMs: 10_000, ttl: 5 * 60_000,
    }) ?? [];
}

function resolveGD(id: string, source: string, signal?: AbortSignal, refresh = false, br = 320) {
    return requests.get(api({ types: 'url', source, id, br: String(br) }), parseUrl, {
        signal, refresh, ttl: 10 * 60_000, waitMs: 10_000,
    });
}

// 封面和歌词是可选信息，配额不足时让出请求机会，避免阻塞开播。
function getAlbumArt(picId: string, size: 300 | 500, source: string, signal?: AbortSignal) {
    if (!picId) return Promise.resolve(null);
    return requests.get(api({ types: 'pic', source, id: picId, size: String(size) }), parseUrl,
        { signal, ttl: 20 * 60_000, timeoutMs: 2000 });
}

function getLyrics(lyricId: string, source: string, signal?: AbortSignal) {
    if (!lyricId) return Promise.resolve(null);
    return requests.get(api({ types: 'lyric', source, id: lyricId }), raw => {
        const data = raw as Partial<Lyrics>;
        return typeof data?.lyric === 'string' && data.lyric ? {
            lyric: data.lyric, tlyric: typeof data.tlyric === 'string' ? data.tlyric : undefined,
        } : null;
    }, { signal, ttl: 20 * 60_000, timeoutMs: 2000 });
}

export function gdProvider(source: string): MusicProvider {
    return {
        source,
        search: (keyword, count, page, signal) => searchGD(keyword, count, page, source, signal),
        resolve: (id, signal, refresh, br) => resolveGD(id, source, signal, refresh, br),
        cover: (id, size, signal) => getAlbumArt(id, size, source, signal),
        lyrics: (id, signal) => getLyrics(id, source, signal),
    };
}
