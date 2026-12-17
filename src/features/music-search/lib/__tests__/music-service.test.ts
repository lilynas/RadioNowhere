import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordingKey, sameRecording, type MusicTrack } from '../music-provider';

const config = vi.hoisted(() => ({ jamendoClientId: '', lastfmApiKey: '' }));
vi.mock('@shared/services/storage-service/settings', () => ({ getSettings: () => config }));

const jam = {
    id: '55', name: 'After Rain', artist_name: 'Indie Guest', album_name: 'Clouds', duration: 245,
    audio: 'https://media.invalid/stream', audiodownload: 'https://media.invalid/download',
    image: 'https://media.invalid/cover', license_ccurl: 'http://creativecommons.org/licenses/by/4.0/',
};
const track: MusicTrack = {
    id: 'a+b==', name: 'Déjà Vu', artist: ['José González'], source: 'netease',
    album: 'Acoustic', picId: 'p', lyricId: 'l',
};

function mockApi(handler: (params: URLSearchParams, hostname: string) => unknown) {
    const fetcher = vi.fn(async (address: string) => {
        const url = new URL(address);
        const data = handler(url.searchParams, url.hostname);
        return data instanceof Response ? data : Response.json(data);
    });
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
}

beforeEach(() => {
    vi.resetModules();
    config.jamendoClientId = '';
    config.lastfmApiKey = '';
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('统一播放源', () => {
    it('首个来源三首都可匹配但解析失败时，第二次验证留给另一来源', async () => {
        const { searchMusicWithValidation, getMusicUrl } = await import('../music-service');
        const fetcher = mockApi(p => {
            if (p.get('types') === 'search') return [track, track, track];
            return { url: p.get('source') === 'joox' ? 'https://media.invalid/joox' : '' };
        });
        const songs = await searchMusicWithValidation('José González', 1, 1, { maxUrlChecks: 2 });
        expect(songs).toMatchObject([{ track: { source: 'joox' }, url: 'https://media.invalid/joox' }]);
        expect(await getMusicUrl(track.id, 320, 'joox')).toBe(songs[0].url);
        expect(fetcher).toHaveBeenCalledTimes(4);
        expect(new URL(fetcher.mock.calls[3][0]).searchParams.get('id')).toBe('a+b==');
    });

    it('一个来源返回损坏的媒体时改试另一个来源', async () => {
        const { searchMusicWithValidation } = await import('../music-service');
        vi.stubGlobal('Audio', class MockAudio {
            onloadedmetadata?: () => void;
            onerror?: () => void;
            set src(value: string) {
                if (value.endsWith('/bad')) this.onerror?.();
                else this.onloadedmetadata?.();
            }
            load() {}
            removeAttribute() {}
        });
        mockApi(p => p.get('types') === 'search' ? [track] :
            { url: 'https://media.invalid/' + (p.get('source') === 'netease' ? 'bad' : 'good') });
        const [match] = await searchMusicWithValidation('Song', 1);
        expect(match.track.source).toBe('joox');
    });

    it('同曲跨平台只入选一次，现场版、不同专辑和翻唱不能作报幕后的替代', async () => {
        const other = { ...track, name: 'Deja-Vu', artist: ['JOSE GONZALEZ'], id: '2', source: 'joox' };
        expect(recordingKey(other)).toBe(recordingKey(track));
        expect(sameRecording(track, other)).toBe(true);
        expect(sameRecording(track, { ...other, name: 'Déjà Vu (Live)' })).toBe(false);
        expect(sameRecording(track, { ...other, album: 'Live Album' })).toBe(false);
        expect(sameRecording(track, { ...other, artist: ['Someone Else'] })).toBe(false);
        expect(sameRecording(track, { ...other, album: '' })).toBe(false);
        const { searchMusicWithValidation } = await import('../music-service');
        mockApi(p => p.get('types') === 'search' ? [p.get('source') === 'netease' ? track : other]
            : { url: 'https://media.invalid/test' });
        expect(await searchMusicWithValidation('song', 2)).toHaveLength(1);
    });

    it('按指定录音找备用来源，忽略第一条错误的版本', async () => {
        const { alternateRecording } = await import('../music-service');
        const fetcher = mockApi(p => p.get('types') === 'search'
            ? [{ ...track, name: track.name + ' remix', id: 'mix' }, { ...track, id: 'right' }]
            : { url: 'https://media.invalid/' + p.get('id') });
        expect(await alternateRecording(track, new AbortController().signal)).toMatchObject({
            track: { source: 'joox', id: 'right' }, url: 'https://media.invalid/right',
        });
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('无凭据时只访问 GD，预选四首和暖场共九次请求，预加载复用地址', async () => {
        const { EpisodeMusic } = await import('@features/content/lib/episode-music');
        const { planEpisode } = await import('@features/content/lib/episode-plan');
        const { getStation } = await import('@features/stations/lib/station-registry');
        const { getMusicUrl } = await import('../music-service');
        vi.useFakeTimers();
        const fetcher = mockApi(p => {
            const artist = p.get('name')!;
            return p.get('types') === 'search'
                ? [1, 2].map(n => ({ ...track, id: artist + n, artist: [artist], name: artist + n }))
                : { url: 'https://media.invalid/' + p.get('id') };
        });
        const preview = vi.fn();
        const music = new EpisodeMusic(planEpisode(getStation('jazz')));
        const load = music.load(undefined, preview);
        await vi.advanceTimersByTimeAsync(9999);
        expect(fetcher).toHaveBeenCalledTimes(5);
        await vi.advanceTimersByTimeAsync(50);
        await load;
        expect(preview).toHaveBeenCalledOnce();
        expect(music.targetCount).toBe(4);
        expect(new Set(music.available.map(r => r.track.source))).toEqual(new Set(['netease', 'joox']));
        await Promise.all(music.available.map(({ track }) => getMusicUrl(track.id, 320, track.source)));
        expect(fetcher).toHaveBeenCalledTimes(9);
        expect(fetcher.mock.calls.every(([url]) => new URL(url).hostname === 'music-api.gdstudio.xyz')).toBe(true);
    });
});

describe('独立曲库与发现', () => {
    it('Jamendo 保留封面、许可和在线播放地址，跳过禁止改编、无许可或无流的条目', async () => {
        config.jamendoClientId = 'client';
        const { jamendo } = await import('../jamendo');
        const fetcher = mockApi(() => ({
            headers: { status: 'success' },
            results: [jam, { ...jam, audio: '' }, { ...jam, license_ccurl: null },
                { ...jam, license_ccurl: 'https://creativecommons.org/licenses/by-nd/3.0/' }],
        }));
        const matches = await jamendo.search('after', 10, 1);
        expect(matches).toMatchObject([{ source: 'jamendo', coverUrl: jam.image,
            licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' }]);
        expect(JSON.stringify(matches)).not.toContain(jam.audio);
        expect(await jamendo.resolve('55')).toBe(jam.audio);
        expect(fetcher).toHaveBeenCalledOnce();
        config.jamendoClientId = '';
        expect(await jamendo.resolve('55')).toBeNull();
    });

    it('Last.fm 只推荐相似艺人，过滤空值、同一人和重音重复，服务异常退回种子池', async () => {
        config.lastfmApiKey = 'key';
        const { similarArtists } = await import('../lastfm');
        const signal = new AbortController().signal;
        mockApi(p => p.get('artist') === 'Bad' ? { error: 10 } : {
            similarartists: { artist: ['José', 'Jose', 'Seed', '', null].map(name => ({ name })) },
        });
        expect(await similarArtists('Seed', signal)).toEqual(['Jose']);
        expect(await similarArtists('Bad', signal)).toEqual([]);
    });

    it('Jamendo 和 Last.fm 真正进入正片，不把流地址或凭据存进台本', async () => {
        config.jamendoClientId = 'jm-test';
        config.lastfmApiKey = 'lf-test';
        const { EpisodeMusic } = await import('@features/content/lib/episode-music');
        const { planEpisode } = await import('@features/content/lib/episode-plan');
        const { getStation } = await import('@features/stations/lib/station-registry');
        vi.useFakeTimers();
        const fetcher = mockApi((p, host) => {
            if (host === 'api.jamendo.com') return { headers: { status: 'success' }, results: [jam] };
            if (host === 'ws.audioscrobbler.com') return { similarartists: { artist: [{ name: 'Related Artist' }] } };
            const artist = p.get('name')!;
            return p.get('types') === 'search' ? [{ ...track, id: artist, artist: [artist], name: 'Song ' + artist }]
                : { url: 'https://media.invalid/stream' };
        });
        const music = new EpisodeMusic(planEpisode(getStation('pop')));
        const load = music.load();
        await vi.advanceTimersByTimeAsync(11_000);
        await load;
        expect(music.targetCount).toBe(4);
        expect(music.available.some(r => r.track.artist.includes('Related Artist'))).toBe(true);
        expect(music.available.some(r => r.track.source === 'jamendo')).toBe(true);
        expect(fetcher.mock.calls.some(([url]) => new URL(url).searchParams.has('tags'))).toBe(true);
        expect(music.describe() + JSON.stringify(music.backupSet())).not.toMatch(/jm-test|lf-test|media.invalid\/stream/);
    });

    it('GD 返回 429 时仍能用独立曲库补齐，未验证的相似艺人不会被报幕', async () => {
        config.jamendoClientId = 'jm-test';
        config.lastfmApiKey = 'lf-test';
        const { EpisodeMusic } = await import('@features/content/lib/episode-music');
        const { planEpisode } = await import('@features/content/lib/episode-plan');
        const { getStation } = await import('@features/stations/lib/station-registry');
        mockApi((p, host) => {
            if (host === 'api.jamendo.com') return { headers: { status: 'success' },
                results: p.has('tags') ? [1, 2, 3, 4].map(n => ({ ...jam, id: n, name: 'Song ' + n, artist_name: 'Band ' + n })) : [] };
            if (host === 'ws.audioscrobbler.com') return { similarartists: { artist: [{ name: 'No Recording' }] } };
            return new Response(null, { status: 429 });
        });
        const music = new EpisodeMusic(planEpisode(getStation('blues')));
        await music.load();
        expect(music.targetCount).toBe(4);
        expect(music.available.every(r => r.track.source === 'jamendo')).toBe(true);
        expect(music.describe()).not.toContain('No Recording');
    });
});
