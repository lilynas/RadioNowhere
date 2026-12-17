import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callChatCompletion } from '@shared/services/ai-service';
import { getCurrentShift, getStation, STATION_ORDER } from '@features/stations/lib/station-registry';
import { getHistory, recordShow, resetHistory } from '@features/history-tracking/lib/history-manager';
import { resetAllDiversityState } from '@features/music-search/lib/diversity-manager';
import { searchMusicWithValidation } from '@features/music-search/lib/music-service';
import { planEpisode } from '../episode-plan';
import { episodeArtists, EpisodeMusic } from '../episode-music';
import { estimateDuration, reviewDraft } from '../episode-script';
import { castDirector } from '../cast-system';
import { WriterAgent } from '../writer-agent';

vi.mock('@shared/services/ai-service', () => ({ callChatCompletion: vi.fn() }));
vi.mock('@features/real-world/lib/world-snapshot', () => ({
    buildWorldSnapshot: async () => ({}),
    formatWorldSnapshotForPrompt: () => '今天的编辑部电讯',
}));
vi.mock('@features/music-search/lib/music-service', () => ({
    searchMusicWithValidation: vi.fn(),
}));

const llm = vi.mocked(callChatCompletion);
const search = vi.mocked(searchMusicWithValidation);

function line(speaker: string, text: string) {
    return { speaker, text, voiceName: '随便改音色' };
}

function talk(text: string, speaker = 'dj') {
    return { type: 'talk' as const, id: '重复ID', scripts: [line(speaker, text)] };
}

function song(index: number) {
    return { type: 'music' as const, id: '重复ID', action: 'play' as const, search: 'M' + index, duration: 9999 };
}

beforeEach(() => {
    llm.mockReset();
    search.mockReset().mockImplementation(async (artist, _max, _page, options) => {
        const track = { id: artist + '-id', artist: [artist], name: artist + '的曲子', album: '专辑', lyricId: 'l', picId: 'p', source: 'test' };
        expect(options?.accept?.({ ...track, artist: [artist + ' Tribute Band'] })).toBe(false);
        return options?.accept?.(track) ? [{ track, url: 'https://example.invalid/private-url' }] : [];
    });
    STATION_ORDER.forEach(resetHistory);
    resetAllDiversityState();
});

afterEach(() => vi.restoreAllMocks());

describe('每期选题与唱片', () => {
    it('按台轮换切入点，按时段限定风格，每个细分流派都有对应唱片', () => {
        for (const id of STATION_ORDER) {
            const station = getStation(id);
            for (const hour of [10, 23]) {
                const shift = getCurrentShift(station, hour);
                const plan = planEpisode(station, undefined, shift, () => 0);
                const nextAngle = () => planEpisode(station, undefined, shift, () => 0).angle.question;
                recordShow('第一期', 'music', [], id, plan.angle.question);
                expect(nextAngle()).not.toBe(plan.angle.question);
                for (let i = 0; i < 12; i++) {
                    const episode = planEpisode(station, undefined, shift, () => i / 12);
                    const artists = episodeArtists(episode);
                    expect(episode.trackSeconds * episode.trackCount + episode.talkChars / 4).toBe(episode.duration);
                    if (station.musicProfile) {
                        expect(artists).toHaveLength(6);
                        expect(episode.angle.buckets).toHaveLength(2);
                        for (const bucket of episode.angle.buckets!) {
                            expect(station.musicProfile.seedBuckets[bucket]?.length).toBeGreaterThan(0);
                        }
                        for (const artist of artists) expect(episode.angle.buckets).toContain(artist.bucket);
                        expect(episode.duration).toBe(900);
                    } else if (id === 'nowhere') {
                        expect(episode.trackCount).toBe(2);
                        expect(episode.duration).toBe(720);
                    } else {
                        expect(artists).toHaveLength(0);
                        expect(episode.duration).toBe(id === 'talk' ? 720 : 240);
                    }
                }
            }
        }
    });

    it('对所有夜话类型都保留搭档，对故事台保留当班 DJ', () => {
        const station = getStation('talk');
        const shift = getCurrentShift(station, 22);
        for (const type of ['talk', 'entertainment', 'mystery', 'interview'] as const) {
            const cast = castDirector.selectCast(type, { residentPool: shift.residentPool, coHosts: true });
            expect(cast.members.map(m => m.roleName)).toEqual(['阿哲', '小鱼', '热线听众']);
        }
        const jazz = getCurrentShift(getStation('jazz'), 15);
        expect(castDirector.selectCast('story', { residentPool: jazz.residentPool }).members[0].roleName).toBe('老陆');
    });

    it('拒绝冒名、重复艺人及不在候选表中的音乐', async () => {
        const plan = planEpisode(getStation('pop'));
        const music = new EpisodeMusic(plan);
        await music.load();
        const cast = castDirector.selectCast('music');
        const review = (index: number) => reviewDraft({
            id: 'test', estimatedDuration: 900, blocks: [talk('先听拍子'), song(1), talk('再听低音'), song(index)],
        }, cast, music, [], 200, false, false);
        expect(() => review(1)).toThrow('重复');
        expect(() => review(99)).toThrow('曲目不存在');
        expect(getHistory('pop').recentSongs).toHaveLength(0);
    });

    it('预编下一期时避开尚未开播的录音，切台后未播曲目不会进入禁播记录', async () => {
        const plan = planEpisode(getStation('jazz'));
        const first = new EpisodeMusic(plan);
        await first.load();
        const previous = {
            id: 'first', estimatedDuration: 900, metadata: { stationId: plan.station.id },
            blocks: first.available.map((_, i) => first.resolve(song(i + 1))!),
        };
        const next = new EpisodeMusic(plan, previous);
        await next.load();
        expect(next.targetCount).toBe(4);
        for (const { track } of next.available) {
            expect(previous.blocks.map(b => b.trackId)).not.toContain(track.id);
        }
        expect(getHistory('jazz').recentSongs).toHaveLength(0);
    });

    it('暖场取用一首备选，不与正片重播，不把播放地址发给模型', async () => {
        search.mockImplementation(async artist => [1, 2].map(n => ({
            track: { id: artist + n, artist: [artist], name: artist + '曲目' + n, album: '', lyricId: '', picId: '', source: 'test' },
            url: 'https://example.invalid/' + artist + '曲目' + n,
        })));
        const preview = vi.fn();
        const music = new EpisodeMusic(planEpisode(getStation('blues')));
        await music.load(undefined, preview);
        expect(preview).toHaveBeenCalledOnce();
        expect(music.describe()).not.toContain(preview.mock.calls[0][0].split('/').pop());
        expect(music.describe()).not.toContain('https://');
        expect(music.targetCount).toBe(4);
    });
});

describe('编剧到时间线', () => {
    it('编剧反复引用虚构录音时，仍能播出本期已核验的曲目', async () => {
        llm.mockResolvedValue(JSON.stringify({ blocks: [talk('看起来像新歌'), song(99)] }));
        const show = await new WriterAgent().generateTimeline(undefined, undefined, undefined, 'music', { station: getStation('jazz') });
        const songs = show.blocks.filter(b => b.type === 'music');
        expect(songs).toHaveLength(4);
        expect(songs.every(song => song.track && song.bucket && !song.search.includes('M99'))).toBe(true);
        expect(show.estimatedDuration).toBeGreaterThan(650);
    });
    it.each(['jazz', 'pop', 'blues'] as const)('%s 音乐专题使用四首真实候选、本站身份和口播估时', async id => {
        const blocks = [];
        for (let n = 1; n <= 4; n++) {
            blocks.push(talk(('你听这一段琴，仔细听。' + n).repeat(23)), song(n));
        }
        blocks.push(talk('还记得开头那一下吗？'));
        const raw = { title: '第一个空拍', estimatedDuration: 10, blocks };
        llm.mockResolvedValue(JSON.stringify({ tool: 'submit_show', args: { timeline_json: raw } }));
        const station = getStation(id);
        const show = await new WriterAgent().generateTimeline(undefined, undefined, undefined, 'music', { station });
        const prompt = llm.mock.calls[0][0].messages[0].content;
        expect(prompt).toContain(station.frequency);
        expect(prompt).toContain(show.metadata?.angle);
        expect(prompt).not.toMatch(/FM 404\.2|请随机选择|参考年代|private-url|8-12 句/);
        expect(llm).toHaveBeenCalledTimes(1);
        const music = show.blocks.filter(b => b.type === 'music');
        expect(music).toHaveLength(4);
        expect(new Set(music.map(b => b.artist)).size).toBe(4);
        expect(music.every(b => b.bucket && b.track?.id === b.trackId && b.duration! > 150 && b.duration! <= 180)).toBe(true);
        expect(show.estimatedDuration).toBeGreaterThan(840);
        expect(show.estimatedDuration).toBeLessThan(1000);
        expect(new Set(show.blocks.map(b => b.id)).size).toBe(show.blocks.length);
        expect(getHistory(id).recentSongs).toHaveLength(0);
    });

    it('识别虚报时长并退稿，按三幕续写，预播时沿用原节目和角色', async () => {
        const milestones: number[] = [];
        llm.mockResolvedValueOnce(JSON.stringify({ blocks: [talk('大家好。', 'host1')], estimatedDuration: 720 }));
        for (let i = 0; i < 3; i++) {
            const scripts = Array.from({ length: 20 }, (_, n) =>
                line(n % 2 ? 'host2' : 'host1', '第' + i + '幕第' + n + '句。' + '你说那把蓝伞是你借来的，可我记得店门口还挂着两把。'.repeat(2)));
            const raw = JSON.stringify({ title: '蓝伞' + i, blocks: [{ type: 'talk', scripts }] });
            llm.mockResolvedValueOnce(i === 1 ? JSON.stringify({ tool: 'submit_show', args: { timeline_json: raw } }) : raw);
        }
        const show = await new WriterAgent().generateTimeline(undefined, '失物招领', '我的伞没人认领。', 'talk', {
            station: getStation('talk'), onProgress: t => milestones.push(t.blocks.length),
        });
        expect(llm).toHaveBeenCalledTimes(4);
        expect(llm.mock.calls[1][0].messages.at(-1)?.content).toContain('可播台词只有');
        expect(llm.mock.calls[2][0].messages.at(-2)?.content).toContain('蓝伞0');
        expect(llm.mock.calls[0][0].messages[0].content).toContain('我的伞没人认领');
        expect(milestones).toHaveLength(3);
        expect(milestones[2]).toBeGreaterThan(milestones[1]);
        expect(show.title).toBe('蓝伞0');
        expect(show.estimatedDuration).toBe(estimateDuration(show.blocks));
        expect(show.estimatedDuration).toBeGreaterThan(650);
        const lines = show.blocks.flatMap(b => b.type === 'talk' ? b.scripts : []);
        expect(new Set(lines.map(s => s.voiceName))).toEqual(new Set(['Rasalgethi', 'Laomedeia']));
        expect(show.blocks.every(b => b.type === 'talk' && b.scripts.length <= 6)).toBe(true);
        expect(search).not.toHaveBeenCalled();
    });

    it('资讯素材不足时可缩短，不强行扩写或添加歌曲', async () => {
        llm.mockResolvedValue(JSON.stringify({ blocks: [talk('本时段暂时没有更多电讯。', 'anchor')] }));
        const show = await new WriterAgent().generateTimeline(undefined, undefined, undefined, 'news', { station: getStation('news') });
        expect(llm).toHaveBeenCalledTimes(1);
        expect(search).not.toHaveBeenCalled();
        expect(show.estimatedDuration).toBeLessThan(10);
        expect(llm.mock.calls[0][0].messages[0].content).toContain('AM 720');
    });

    it('切台后不能发布旧台续稿', async () => {
        const ctl = new AbortController();
        const onProgress = vi.fn();
        llm.mockImplementationOnce(async () => {
            ctl.abort();
            return JSON.stringify({ blocks: [talk('前一个台的内容', 'anchor')] });
        });
        await expect(new WriterAgent().generateTimeline(undefined, undefined, undefined, 'news', {
            station: getStation('news'), signal: ctl.signal, onProgress,
        })).rejects.toMatchObject({ name: 'AbortError' });
        expect(onProgress).not.toHaveBeenCalled();
    });
});
