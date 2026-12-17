// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import {
    addProhibitedArtist,
    isArtistProhibited,
    getProhibitedArtists,
    analyzeDiversity,
    clearProhibitedArtists,
    loadProhibitedArtists,
    computeDynamicBanHours,
    getBanDurationMs,
    getArtistLastPlayedAt,
    recordGlobalTrack,
    isTrackRecentlyPlayedGlobally,
    resetAllDiversityState,
} from '../diversity-manager';

describe('diversity-manager (v2 per-station)', () => {
    beforeEach(() => {
        localStorage.clear();
        resetAllDiversityState();
    });

    it('isolates prohibited artists per station', () => {
        addProhibitedArtist('Miles Davis', 'jazz');
        expect(isArtistProhibited('miles davis', 'jazz')).toBe(true);
        expect(isArtistProhibited('Miles Davis', 'nowhere')).toBe(false);
        expect(getProhibitedArtists('jazz')).toEqual(['Miles Davis']);
        expect(getProhibitedArtists('nowhere')).toEqual([]);
    });

    it('computes dynamic ban hours clamped to [2, 24]', () => {
        // 50 位艺人 / 8 首每小时 * 0.6 = 3.75h
        expect(computeDynamicBanHours(50, 8)).toBe(3.75);
        // 极小池子钳制到 2h
        expect(computeDynamicBanHours(10, 10)).toBe(2);
        // 极大池子或无种子池钳制到 24h
        expect(computeDynamicBanHours(500, 5)).toBe(24);
        expect(computeDynamicBanHours(0, 8)).toBe(24);

        // nowhere 无种子池保持 24h，jazz 动态窗口明显短于 24h
        expect(getBanDurationMs('nowhere')).toBe(24 * 60 * 60 * 1000);
        expect(getBanDurationMs('jazz')).toBeLessThan(6 * 60 * 60 * 1000);
        expect(getBanDurationMs('jazz')).toBeGreaterThanOrEqual(2 * 60 * 60 * 1000);
    });

    it('migrates legacy v1 prohibited list into nowhere station', () => {
        const freshTime = Date.now() - 1 * 60 * 60 * 1000;
        const expiredTime = Date.now() - 25 * 60 * 60 * 1000;
        localStorage.setItem(
            'radio_nowhere_prohibited_artists_v1',
            JSON.stringify([
                { artist: 'Expired Artist', timestamp: expiredTime },
                { artist: 'Fresh Artist', timestamp: freshTime },
            ])
        );

        loadProhibitedArtists('nowhere');
        expect(isArtistProhibited('Expired Artist', 'nowhere')).toBe(false);
        expect(isArtistProhibited('Fresh Artist', 'nowhere')).toBe(true);
        expect(isArtistProhibited('Fresh Artist', 'jazz')).toBe(false);
        expect(localStorage.getItem('radio_nowhere_prohibited_artists_v1')).toBeNull();
        expect(getArtistLastPlayedAt('Expired Artist', 'nowhere')).toBe(expiredTime);
    });

    it('tracks cross-station 2-hour global track dedupe window', () => {
        recordGlobalTrack('Autumn Leaves');
        expect(isTrackRecentlyPlayedGlobally('autumn leaves')).toBe(true);
        expect(isTrackRecentlyPlayedGlobally('Blue in Green')).toBe(false);
    });

    it('normalizes cross-catalog song names and spelling variants for artist rotation', () => {
        recordGlobalTrack('Déjà-Vu');
        expect(isTrackRecentlyPlayedGlobally('DEJA VU')).toBe(true);
        addProhibitedArtist('José González', 'nowhere');
        expect(isArtistProhibited('Jose Gonzalez', 'nowhere')).toBe(true);
        expect(isArtistProhibited('Jose Gonzalez', 'jazz')).toBe(false);
    });

    it('scores diversity accurately and zeroes out score on prohibited violation', () => {
        clearProhibitedArtists('nowhere');
        const high = analyzeDiversity(['陈粒', 'Bill Evans', '宇多田光'], 'nowhere');
        expect(high.violations).toHaveLength(0);
        expect(high.score).toBe(100);

        addProhibitedArtist('Bill Evans', 'nowhere');
        const violated = analyzeDiversity(['陈粒', 'Bill Evans', '宇多田光'], 'nowhere');
        expect(violated.violations).toEqual(['Bill Evans']);
        expect(violated.score).toBe(0);
    });
});
