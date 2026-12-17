/** 只把可以持久化的曲目信息放进台本。临时播放地址由提供方单独缓存。 */
export interface MusicTrack {
    id: string;
    name: string;
    artist: string[];
    album: string;
    picId: string;
    lyricId: string;
    source: string;
    duration?: number;
    coverUrl?: string;
    licenseUrl?: string;
}

export interface Lyrics {
    lyric: string;
    tlyric?: string;
}

export interface MusicProvider {
    source: string;
    search(keyword: string, count: number, page: number, signal?: AbortSignal): Promise<MusicTrack[]>;
    resolve(id: string, signal?: AbortSignal, refresh?: boolean, bitrate?: number): Promise<string | null>;
    cover?(id: string, size: 300 | 500, signal?: AbortSignal): Promise<string | null>;
    lyrics?(id: string, signal?: AbortSignal): Promise<Lyrics | null>;
}

export interface PlayableTrack {
    track: MusicTrack;
    url: string;
}

export function artistKey(value: string): string {
    return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function titleKey(value: string): string {
    return artistKey(value) || value.trim().toLowerCase();
}

function artistList(track: MusicTrack): string {
    return track.artist.map(artistKey).sort().join('|');
}

export function recordingKey(track: MusicTrack): string {
    return artistList(track) + ':' + titleKey(track.name);
}

/** 跨源重试比去重更严格。未知专辑、不同标注的现场版、翻唱或混音均不替换。 */
export function sameRecording(a: MusicTrack, b: MusicTrack): boolean {
    const album = artistKey(a.album);
    return !!album && album === artistKey(b.album) && !!artistList(a)
        && recordingKey(a) === recordingKey(b)
        && (!a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 2);
}

export function mediaUrl(value: unknown): string | undefined {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return;
    try {
        const url = new URL(value);
        if (!url.username && !url.password) return url.href;
    } catch { /* 无效的上游地址 */ }
}

export function audioFormat(url: string, source?: string): string {
    return /\.(mp3|ogg|flac|aac|m4a|wav|webm)(?:[?#]|$)/i.exec(url)?.[1].toLowerCase()
        ?? (source === 'bilibili' ? 'm4a' : 'mp3');
}

export const SOURCE_NAMES: Record<string, string> = {
    netease: '网易云音乐', joox: 'JOOX', bilibili: '哔哩哔哩', kuwo: '酷我音乐', jamendo: 'Jamendo',
};
