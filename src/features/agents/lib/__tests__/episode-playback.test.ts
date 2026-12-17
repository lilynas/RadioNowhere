import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioMixer } from '@shared/services/audio-service/mixer';
import type { MusicBlock } from '@shared/types/radio-core';
import { getHistory, resetHistory } from '@features/history-tracking/lib/history-manager';
import { isArtistProhibited, resetAllDiversityState } from '@features/music-search/lib/diversity-manager';
import { alternateRecording, getMusicUrl, searchMusicWithValidation } from '@features/music-search/lib/music-service';
import { createDefaultState, musicBlockKey } from '../director-types';
import { executeMusicBlock, prepareMusicBlock } from '../music-executor';

vi.mock('@features/music-search/lib/music-service', () => ({
    getMusicUrl: vi.fn(), searchMusicWithValidation: vi.fn(), alternateRecording: vi.fn(),
}));

const track = {
    name: 'Song', id: 'recording1', source: 'test', artist: ['Artist 1', 'Artist 2'],
    album: 'Album', lyricId: '', picId: '',
};
const block: MusicBlock = {
    id: 'music-1', type: 'music', action: 'play', search: 'Artist 1, Artist 2 - Song',
    duration: 180, bucket: 'Cool Jazz', track,
};

function session() {
    const state = createDefaultState();
    state.isRunning = true;
    state.context = {
        timeline: { id: 'one', blocks: [block], estimatedDuration: 180, metadata: { stationId: 'jazz' } },
        currentBlockIndex: 0, isPaused: false,
    };
    return state;
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

describe('节目音乐播放', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        resetHistory('jazz');
        resetAllDiversityState();
        vi.mocked(getMusicUrl).mockReset().mockResolvedValue('https://example.invalid/track');
        vi.spyOn(audioMixer, 'playMusic').mockResolvedValue({ success: true });
        vi.spyOn(audioMixer, 'fadeMusic').mockResolvedValue();
        vi.spyOn(audioMixer, 'stopMusic').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('预加载不算已播，缓存命中后按真实艺人与细分类别记一次，提前结束无静音', async () => {
        const state = session();
        vi.stubGlobal('fetch', vi.fn());
        await prepareMusicBlock(state, block);
        expect(getHistory('jazz').recentSongs).toHaveLength(0);
        expect(isArtistProhibited('Artist 1', 'jazz')).toBe(false);
        expect(state.musicCache.get(musicBlockKey(block))).toEqual(track);
        expect(fetch).not.toHaveBeenCalled();
        const play = executeMusicBlock(state, block, delay);
        await vi.advanceTimersByTimeAsync(2000);
        vi.mocked(audioMixer.playMusic).mock.calls[0][1]?.onEnd?.();
        await vi.advanceTimersByTimeAsync(200);
        await play;
        expect(audioMixer.stopMusic).toHaveBeenCalledOnce();
        expect(audioMixer.fadeMusic).not.toHaveBeenCalled();
        expect(getHistory('jazz').recentSongs).toMatchObject([
            { title: 'Song', artist: 'Artist 1, Artist 2', bucket: 'Cool Jazz' },
        ]);
        expect(isArtistProhibited('Artist 2', 'jazz')).toBe(true);
    });

    it('直播时暂停不消耗歌曲时长', async () => {
        const state = session();
        const play = executeMusicBlock(state, { ...block, duration: 3 }, delay);
        await vi.advanceTimersByTimeAsync(1000);
        state.context!.isPaused = true;
        await vi.advanceTimersByTimeAsync(6000);
        expect(audioMixer.stopMusic).not.toHaveBeenCalled();
        state.context!.isPaused = false;
        await vi.advanceTimersByTimeAsync(2200);
        await play;
        expect(audioMixer.fadeMusic).toHaveBeenCalledOnce();
        expect(audioMixer.stopMusic).toHaveBeenCalledOnce();
    });

    it('已报幕的录音失效时不乱换歌，也不污染历史', async () => {
        vi.mocked(getMusicUrl).mockResolvedValue(null);
        await executeMusicBlock(session(), block, delay);
        expect(searchMusicWithValidation).not.toHaveBeenCalled();
        expect(audioMixer.playMusic).not.toHaveBeenCalled();
        expect(getHistory('jazz').recentSongs).toHaveLength(0);
    });

    it('同名曲的音源和 ID 分开缓存，换源成功才记播放历史', async () => {
        const state = session();
        const other = { ...track, source: 'joox' };
        const original = { ...track, source: 'netease' };
        const current = { ...block, track: original, duration: 0 };
        expect(musicBlockKey(current)).not.toBe(musicBlockKey({ ...block, track: other }));
        vi.mocked(audioMixer.playMusic).mockResolvedValueOnce({ success: false });
        vi.mocked(alternateRecording).mockResolvedValueOnce({ track: other, url: 'https://example.invalid/other' });
        await executeMusicBlock(state, current, delay);
        expect(audioMixer.playMusic).toHaveBeenCalledTimes(2);
        expect(audioMixer.playMusic).toHaveBeenLastCalledWith('https://example.invalid/other',
            expect.objectContaining({ html5: true, format: 'mp3' }));
        expect(state.musicCache.get(musicBlockKey(current))).toEqual(other);
        expect(getHistory('jazz').recentSongs).toHaveLength(1);
    });

    it('地址过期时先续签原曲，成功后不再换源', async () => {
        const state = session();
        vi.mocked(alternateRecording).mockClear();
        vi.mocked(getMusicUrl).mockResolvedValueOnce('https://example.invalid/stale');
        vi.mocked(audioMixer.playMusic).mockResolvedValueOnce({ success: false });
        await executeMusicBlock(state, { ...block, duration: 0 }, delay);
        expect(getMusicUrl).toHaveBeenLastCalledWith(track.id, 320, track.source, expect.any(AbortSignal), true);
        expect(audioMixer.playMusic).toHaveBeenCalledTimes(2);
        expect(alternateRecording).not.toHaveBeenCalled();
    });

    it('切台后返回的旧音源不得开始播放', async () => {
        const state = session();
        const play = executeMusicBlock(state, block, delay);
        state.currentSessionId++;
        await play;
        expect(audioMixer.playMusic).not.toHaveBeenCalled();
    });
});
