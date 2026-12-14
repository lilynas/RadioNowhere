import { describe, it, expect, vi } from 'vitest';
import { GlobalState } from '../index';

describe('GlobalState', () => {
    it('clears songsWithLyrics on reset()', () => {
        const state = new GlobalState();
        state.addTrack('Blue in Green');
        state.addTopic('Jazz night', 'host1');
        state.addRecentlyPlayedSong({ name: 'Blue in Green', artist: 'Miles Davis', lyrics: 'instrumental' });

        expect(state.getRecentSongsWithLyrics(5)).toHaveLength(1);
        state.reset();
        expect(state.getRecentTracks(5)).toHaveLength(0);
        expect(state.getRecentTopics(5)).toHaveLength(0);
        expect(state.getRecentSongsWithLyrics(5)).toHaveLength(0);
    });

    it('prevents concurrent compressHistory() calls via re-entrancy lock', async () => {
        const state = new GlobalState();
        let resolveCompress!: (val: string) => void;
        const compressSpy = vi.fn(() => new Promise<string>((resolve) => {
            resolveCompress = resolve;
        }));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (state as any).callAICompress = compressSpy;

        // 连续写入超过 MAX_TRACK_HISTORY(20) + COMPRESS_THRESHOLD(25) 的记录
        for (let i = 0; i < 30; i++) {
            state.addTrack(`Track ${i}`);
        }

        // 即使多次触发，由于防重入锁，同时只应发出 1 次 AI 压缩请求
        expect(compressSpy).toHaveBeenCalledTimes(1);

        resolveCompress('总结：播放了多首爵士曲目');
        await new Promise(r => setTimeout(r, 10));
        expect(state.getContextSummary().compressedHistory).toContain('总结');
    });
});
