/**
 * Music Discovery Engine - 电台专属候选池抽签引擎
 * 按子流派分桶轮转 + 动态禁播过滤 + 池子耗尽时 LRU 软惩罚兜底
 */

import {
    getArtistLastPlayedAt,
    isArtistProhibited,
} from '@features/music-search/lib/diversity-manager';
import { getHistory } from '@features/history-tracking/lib/history-manager';
import { radioMonitor } from '@shared/services/monitor-service';
import {
    getArtistPreferenceMultiplier,
    getBucketPreferenceMultiplier,
} from './station-feedback';
import { StationConfig, StationShift } from './station-types';

export interface MusicCandidate {
    artist: string;
    bucket: string;
    era: string;
    region: string;
    usedLruFallback: boolean;
}

export interface DiversityStats {
    windowSize: number;
    uniqueArtists: number;
    uniqueBuckets: number;
    maxArtistRepeats: number;
}

export interface CandidatePoolOptions {
    count?: number;
    /** 近期已播子流派桶（用于测试或内存模拟；不传则从 history-manager 读取） */
    recentBuckets?: string[];
    /** 自定义判定禁播（用于离线模拟测试） */
    isProhibitedFn?: (artist: string) => boolean;
    /** 自定义上次播放时间（用于离线模拟测试） */
    lastPlayedAtFn?: (artist: string) => number;
    /** 随机数生成器（用于可复现测试） */
    rng?: () => number;
}

function pickWeighted<T>(items: Array<{ item: T; weight: number }>, rng: () => number): T | null {
    const valid = items.filter(i => i.weight > 0);
    if (valid.length === 0) return null;
    const total = valid.reduce((sum, i) => sum + i.weight, 0);
    let threshold = rng() * total;
    for (const entry of valid) {
        threshold -= entry.weight;
        if (threshold <= 0) return entry.item;
    }
    return valid[valid.length - 1].item;
}

/**
 * 为指定电台构建本期候选艺人池（6~8 位）
 */
export function buildCandidatePool(
    station: StationConfig,
    _shift?: StationShift,
    options?: CandidatePoolOptions
): MusicCandidate[] {
    const profile = station.musicProfile;
    if (!profile || Object.keys(profile.seedBuckets).length === 0) {
        return [];
    }

    const rng = options?.rng ?? Math.random;
    const targetCount = Math.max(1, Math.min(options?.count ?? 7, 12));
    const isProhibited = options?.isProhibitedFn ?? ((artist: string) => isArtistProhibited(artist, station.id));
    const lastPlayedAt = options?.lastPlayedAtFn ?? ((artist: string) => getArtistLastPlayedAt(artist, station.id));

    // 统计最近 16 首歌中各子流派桶的出现次数
    const bucketCounts = new Map<string, number>();
    const recentBucketList = options?.recentBuckets ??
        getHistory(station.id).recentSongs
            .slice(-16)
            .map(s => s.bucket)
            .filter((b): b is string => Boolean(b));

    for (const b of recentBucketList) {
        bucketCounts.set(b, (bucketCounts.get(b) || 0) + 1);
    }

    const bucketNames = Object.keys(profile.seedBuckets);
    const chosenArtists = new Set<string>();
    const chosenBucketsInRound = new Map<string, number>();
    const candidates: MusicCandidate[] = [];

    const eras = profile.eras.length > 0 ? profile.eras : ['经典'];
    const regions = profile.regions.length > 0 ? profile.regions : ['全球'];

    for (let i = 0; i < targetCount; i++) {
        // 1. 计算桶权重：1 / (1 + 历史出现次数 + 本轮已选次数 * 2)
        const weightedBuckets = bucketNames
            .map(bucket => {
                const artists = profile.seedBuckets[bucket] || [];
                const remaining = artists.filter(a => !chosenArtists.has(a.toLowerCase()));
                if (remaining.length === 0) return null;
                const histCount = bucketCounts.get(bucket) || 0;
                const roundCount = chosenBucketsInRound.get(bucket) || 0;
                const prefMult = getBucketPreferenceMultiplier(station.id, bucket);
                const weight = (1 / (1 + histCount + roundCount * 2)) * prefMult;
                return { item: bucket, weight };
            })
            .filter((x): x is { item: string; weight: number } => Boolean(x));

        const pickedBucket = pickWeighted(weightedBuckets, rng);
        if (!pickedBucket) break;

        // 2. 在桶内挑选艺人：优先未禁播的；全禁播时退回 LRU 软惩罚
        const bucketArtists = (profile.seedBuckets[pickedBucket] || [])
            .filter(a => !chosenArtists.has(a.toLowerCase()));

        const fresh = bucketArtists.filter(a => !isProhibited(a));
        let selectedArtist: string;
        let usedLruFallback = false;

        if (fresh.length > 0) {
            const weightedArtists = fresh.map(artist => ({
                item: artist,
                weight: getArtistPreferenceMultiplier(station.id, artist),
            }));
            selectedArtist = pickWeighted(weightedArtists, rng) ?? fresh[0];
        } else {
            usedLruFallback = true;
            const sortedByLru = [...bucketArtists].sort(
                (a, b) => lastPlayedAt(a) - lastPlayedAt(b)
            );
            selectedArtist = sortedByLru[0];
        }

        chosenArtists.add(selectedArtist.toLowerCase());
        chosenBucketsInRound.set(pickedBucket, (chosenBucketsInRound.get(pickedBucket) || 0) + 1);

        candidates.push({
            artist: selectedArtist,
            bucket: pickedBucket,
            era: eras[Math.floor(rng() * eras.length)],
            region: regions[Math.floor(rng() * regions.length)],
            usedLruFallback,
        });
    }

    return candidates;
}

/**
 * 格式化候选池 Prompt 片段（注入 WriterAgent）
 */
export function formatCandidatePoolForPrompt(station: StationConfig, candidates: MusicCandidate[]): string {
    if (candidates.length === 0) return '';

    const lines = [
        `## 🎯 ${station.frequency} ${station.name} 本期候选艺人池（严格限定）`,
        '本期所有音乐块请**仅从以下候选艺人中选择**，并用 `search_music` 检索真实可播放曲目（尽量覆盖不同子流派）：',
        ...candidates.map((c, idx) =>
            `${idx + 1}. **${c.artist}**（子流派：${c.bucket}｜参考年代：${c.era}｜地域：${c.region}）`
        ),
        '',
        '⚠️ 严禁脱离上述候选池自行推荐流行榜单熟脸歌手。'
    ];

    return lines.join('\n');
}

/**
 * 计算并记录最近 16 首歌的多样性统计到 radioMonitor
 */
export function computeAndLogDiversityStats(
    station: StationConfig,
    recentPlays?: Array<{ artist: string; bucket?: string }>
): DiversityStats {
    const records = recentPlays ??
        getHistory(station.id).recentSongs
            .slice(-16)
            .map(s => ({ artist: s.artist || s.title, bucket: s.bucket }));

    const artistCounts = new Map<string, number>();
    const buckets = new Set<string>();

    for (const r of records) {
        const key = r.artist.trim().toLowerCase();
        if (key) {
            artistCounts.set(key, (artistCounts.get(key) || 0) + 1);
        }
        if (r.bucket) {
            buckets.add(r.bucket);
        }
    }

    let maxRepeats = 0;
    for (const count of artistCounts.values()) {
        if (count > maxRepeats) maxRepeats = count;
    }

    const stats: DiversityStats = {
        windowSize: records.length,
        uniqueArtists: artistCounts.size,
        uniqueBuckets: buckets.size,
        maxArtistRepeats: maxRepeats,
    };

    radioMonitor.log(
        'DIRECTOR',
        `[DIVERSITY:${station.id}] window=${stats.windowSize} uniqueArtists=${stats.uniqueArtists} buckets=${stats.uniqueBuckets} maxRepeat=${stats.maxArtistRepeats}`,
        'info'
    );

    return stats;
}
