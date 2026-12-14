import { describe, it, expect, beforeEach } from 'vitest';
import { getActiveStations, getStation, getCurrentShift, getStationSeedPoolSize } from '../station-registry';
import { buildCandidatePool } from '../music-discovery';
import {
    recordStationFeedback,
    getArtistPreferenceMultiplier,
    getBucketPreferenceMultiplier,
    clearStationFeedback,
} from '../station-feedback';
import { castDirector } from '@features/content/lib/cast-system';

// 确定性伪随机数生成器（Mulberry32）
function createSeededRng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

describe('station-registry & music-discovery (Phase 2a + 2b)', () => {
    beforeEach(() => {
        clearStationFeedback();
    });

    it('registers all 6 GTA stations and every seeded music station meets >=40 artists & >=4 per bucket', () => {
        const all = getActiveStations();
        expect(all.map(s => s.id)).toEqual(['nowhere', 'jazz', 'blues', 'pop', 'news', 'talk']);

        for (const id of ['jazz', 'blues', 'pop'] as const) {
            const st = getStation(id);
            expect(st.musicProfile).toBeDefined();
            expect(getStationSeedPoolSize(st), `${id} total artists`).toBeGreaterThanOrEqual(40);
            for (const [bucket, artists] of Object.entries(st.musicProfile!.seedBuckets)) {
                expect(artists.length, `${id}/${bucket}`).toBeGreaterThanOrEqual(4);
            }
        }
    });

    it('clamps station preference feedback multipliers within [0.3, 2.0] and isolates per station', () => {
        for (let i = 0; i < 10; i++) {
            recordStationFeedback('jazz', { artist: 'Bill Evans', bucket: 'Cool Jazz', delta: 1 });
            recordStationFeedback('jazz', { artist: 'Miles Davis', bucket: 'Bebop', delta: -1 });
        }
        expect(getArtistPreferenceMultiplier('jazz', 'Bill Evans')).toBe(2.0);
        expect(getBucketPreferenceMultiplier('jazz', 'Cool Jazz')).toBe(2.0);
        expect(getArtistPreferenceMultiplier('jazz', 'Miles Davis')).toBe(0.3);
        expect(getBucketPreferenceMultiplier('jazz', 'Bebop')).toBe(0.3);
        // 其他台不受影响
        expect(getArtistPreferenceMultiplier('blues', 'Bill Evans')).toBe(1.0);
    });

    it('matches day and cross-midnight night shifts accurately', () => {
        const jazz = getStation('jazz');
        expect(getCurrentShift(jazz, 10).id).toBe('day');
        expect(getCurrentShift(jazz, 18).id).toBe('day');
        expect(getCurrentShift(jazz, 19).id).toBe('night');
        expect(getCurrentShift(jazz, 23).id).toBe('night');
        expect(getCurrentShift(jazz, 2).id).toBe('night');
        expect(getCurrentShift(jazz, 5).id).toBe('night');
        expect(getCurrentShift(jazz, 6).id).toBe('day');
    });

    it('offline 16-track simulation across 200 seeds for jazz, blues & pop: maxArtistRepeat <= 1 & uniqueBuckets >= 4', () => {
        for (const stationId of ['jazz', 'blues', 'pop'] as const) {
            const station = getStation(stationId);

            for (let seed = 1; seed <= 200; seed++) {
                const rng = createSeededRng(seed);
                const playedAt = new Map<string, number>();
                const recentBuckets: string[] = [];
                const artistCounts = new Map<string, number>();
                let clock = 1_000_000;

                for (let step = 0; step < 16; step++) {
                    clock += 7.5 * 60 * 1000;
                    const candidates = buildCandidatePool(station, undefined, {
                        count: 6,
                        recentBuckets: recentBuckets.slice(-16),
                        isProhibitedFn: (artist) => playedAt.has(artist.toLowerCase()),
                        lastPlayedAtFn: (artist) => playedAt.get(artist.toLowerCase()) ?? 0,
                        rng,
                    });

                    expect(candidates.length).toBeGreaterThan(0);
                    const chosen = candidates[Math.floor(rng() * candidates.length)];
                    const key = chosen.artist.toLowerCase();
                    playedAt.set(key, clock);
                    recentBuckets.push(chosen.bucket);
                    artistCounts.set(key, (artistCounts.get(key) || 0) + 1);
                }

                const maxRepeat = Math.max(...artistCounts.values());
                const uniqueBuckets = new Set(recentBuckets).size;

                expect(maxRepeat, `${stationId} seed ${seed} maxRepeat`).toBeLessThanOrEqual(1);
                expect(uniqueBuckets, `${stationId} seed ${seed} uniqueBuckets`).toBeGreaterThanOrEqual(4);
            }
        }
    });

    it('falls back to LRU soft penalty when all artists are prohibited', () => {
        const jazz = getStation('jazz');
        const allArtists = Object.values(jazz.musicProfile!.seedBuckets).flat();
        const playedAt = new Map<string, number>();
        allArtists.forEach((a, idx) => playedAt.set(a.toLowerCase(), 1000 + idx * 10));

        const candidates = buildCandidatePool(jazz, undefined, {
            count: 5,
            isProhibitedFn: () => true, // 全部禁播
            lastPlayedAtFn: (a) => playedAt.get(a.toLowerCase()) ?? 0,
            rng: createSeededRng(42),
        });

        expect(candidates).toHaveLength(5);
        expect(candidates.every(c => c.usedLruFallback)).toBe(true);
    });

    it('respects station allowedShowTypes and residentPool in CastDirector', () => {
        const jazz = getStation('jazz');
        const dayShift = getCurrentShift(jazz, 10);

        const allowed = new Set(Object.keys(jazz.allowedShowTypes!));
        for (let i = 0; i < 30; i++) {
            const picked = castDirector.randomShowType(jazz.allowedShowTypes);
            expect(allowed.has(picked)).toBe(true);
        }

        const cast = castDirector.selectCast('music', { residentPool: dayShift.residentPool });
        expect(cast.members[0].roleName).toBe('老陆');
        expect(cast.members[0].voiceName).toBe('Gacrux');
    });
});
