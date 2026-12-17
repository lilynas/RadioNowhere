import { getSettings } from '@shared/services/storage-service/settings';
import { gdProvider } from './gd-provider';
import { reportSource, sourcePenalty } from './source-health';
import { canStream } from './stream-check';
import { jamendo } from './jamendo';
import { recordingKey, sameRecording, type MusicProvider, type MusicTrack, type PlayableTrack } from './music-provider';

const netease = gdProvider('netease');
const joox = gdProvider('joox');
const bilibili = gdProvider('bilibili');
const registry = new Map([netease, joox, bilibili, jamendo, gdProvider('kuwo')].map(p => [p.source, p]));
let turn = 0;

function providers(): MusicProvider[] {
    // 两个曲库轮流首查，视频来源用于补缺。旧台本仍可按 ID 尝试酷我。
    const list = turn++ % 2 === 0 ? [netease, joox] : [joox, netease];
    if (getSettings().jamendoClientId) list.push(jamendo);
    list.push(bilibili);
    return list.sort((a, b) => sourcePenalty(a.source) - sourcePenalty(b.source));
}

export async function searchMusic(keyword: string, count = 10, page = 1, source?: string, signal?: AbortSignal) {
    if (source) return registry.get(source)?.search(keyword, count, page, signal) ?? [];
    for (const provider of providers()) {
        if (signal?.aborted) break;
        const tracks = await provider.search(keyword, count, page, signal);
        if (tracks.length) return tracks;
    }
    return [];
}

export async function getMusicUrl(id: string, br: 128 | 192 | 320 | 740 | 999 = 320,
    source = 'netease', signal?: AbortSignal, refresh = false) {
    return registry.get(source)?.resolve(id, signal, refresh, br) ?? null;
}

export async function getAlbumArt(id: string, size: 300 | 500 = 300, source = 'netease', signal?: AbortSignal) {
    return registry.get(source)?.cover?.(id, size, signal) ?? null;
}

export async function getLyrics(id: string, source = 'netease', signal?: AbortSignal) {
    return registry.get(source)?.lyrics?.(id, signal) ?? null;
}

interface SearchOptions {
    accept?: (track: MusicTrack) => boolean;
    maxUrlChecks?: number;
    signal?: AbortSignal;
    excludeSource?: string;
    /** 有合格录音时，额外的暖场备选只在当前来源中寻找。 */
    optionalExtra?: boolean;
    /** 艺人选曲在匹配结果前几名中抽样，指定曲目检索则保持原顺序。 */
    sampleTop?: number;
}

export async function searchMusicWithValidation(
    keyword: string, maxResults = 5, page = 1, options: SearchOptions = {},
): Promise<PlayableTrack[]> {
    const { signal, accept, excludeSource, maxUrlChecks = 6 } = options;
    const selected: PlayableTrack[] = [];
    const seen = new Set<string>();
    const attempted = new Set<string>();
    let checks = 0;
    const done = () => signal?.aborted || selected.length >= maxResults || checks >= maxUrlChecks;
    const pools = providers().filter(p => p.source !== excludeSource).map(provider => ({
        provider, tracks: undefined as MusicTrack[] | undefined,
    }));
    // 第一首解析失败就给下一家机会。所有来源尝试过后才回到该来源的后续结果。
    do {
        for (const pool of pools) {
            if (done()) break;
            const { provider } = pool;
            if (!pool.tracks) {
                const started = Date.now();
                const tracks = await provider.search(keyword, 10, page, signal);
                if (signal?.aborted) break;
                reportSource(provider.source, 'search', tracks.length > 0, started);
                pool.tracks = tracks.filter(track => !accept || accept(track));
            }
            while (pool.tracks.length && !done()) {
                const range = Math.min(pool.tracks.length, options.sampleTop ?? 1);
                const [track] = pool.tracks.splice(range > 1 ? Math.floor(Math.random() * range) : 0, 1);
                const key = recordingKey(track);
                const id = provider.source + ':' + track.id;
                if (seen.has(key) || attempted.has(id)) continue;
                attempted.add(id);
                checks++;
                const started = Date.now();
                const url = await provider.resolve(track.id, signal);
                if (signal?.aborted) break;
                if (!url || !await canStream(url, signal)) {
                    if (signal?.aborted) break;
                    reportSource(provider.source, 'resolve', false, started);
                    break;
                }
                reportSource(provider.source, 'resolve', true, started);
                seen.add(key);
                selected.push({ track, url });
            }
            if (options.optionalExtra && selected.length) return selected;
        }
    } while (!done() && pools.some(p => p.tracks?.length));
    return selected;
}

export async function alternateRecording(track: MusicTrack, signal: AbortSignal) {
    if (!track.album || !track.artist.length || !registry.has(track.source)) return;
    const [match] = await searchMusicWithValidation(track.artist[0] + ' ' + track.name, 1, 1, {
        signal, excludeSource: track.source, maxUrlChecks: 2, accept: candidate => sameRecording(track, candidate),
    });
    return match;
}

export async function getRandomTrack(keyword: string): Promise<MusicTrack | null> {
    const tracks = await searchMusic(keyword, 20);
    return tracks[Math.floor(Math.random() * tracks.length)] ?? null;
}

export async function getCompleteTrackData(track: MusicTrack) {
    const [url, albumArt, lyrics] = await Promise.all([
        getMusicUrl(track.id, 320, track.source),
        track.coverUrl ?? getAlbumArt(track.picId, 300, track.source),
        getLyrics(track.lyricId, track.source),
    ]);
    return { track, url, albumArt, lyrics };
}
