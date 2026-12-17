import { isSongPlayed } from '@features/history-tracking/lib/history-manager';
import { isArtistProhibited, getArtistLastPlayedAt } from '@features/music-search/lib/diversity-manager';
import { getSettings } from '@shared/services/storage-service/settings';
import { searchMusicWithValidation } from '@features/music-search/lib/music-service';
import { artistKey, titleKey, type MusicTrack, type PlayableTrack } from '@features/music-search/lib/music-provider';
import { reportSource } from '@features/music-search/lib/source-health';
import { canStream } from '@features/music-search/lib/stream-check';
import { similarArtists } from '@features/music-search/lib/lastfm';
import { discoverJamendo } from '@features/music-search/lib/jamendo';
import { buildCandidatePool, MusicCandidate } from '@features/stations/lib/music-discovery';
import { getArtistPreferenceMultiplier } from '@features/stations/lib/station-feedback';
import type { MusicBlock, ShowTimeline } from '@shared/types/radio-core';
import type { EpisodePlan } from './episode-plan';

// 标签只描述搜索范围。保留原电台的题目和子流派，不把其他风格塞进本期。
const tags: Record<string, string> = {
    'Bossa Nova': 'bossanova', 'Jazz Fusion': 'jazzfusion', 'Vocal Jazz': 'jazz+vocal',
    'Bebop': 'bebop', 'Hard Bop': 'bebop', 'Cool Jazz': 'jazz+chillout',
    'Soul & Spiritual Jazz': 'jazz+soul', 'Japanese & Contemporary Jazz': 'jazz',
    'Delta & Acoustic Blues': 'acoustic+blues', 'Chicago Blues': 'blues',
    'Electric & Modern Blues': 'blues+guitar', 'Blues Rock': 'blues+rock',
    'Soul & R&B Blues': 'blues+soul', 'Classic Road Rock': 'classicrock',
    'Japanese City Pop': 'citypop', '80s Synthpop & New Wave': 'synthpop',
    'Funk & Disco': 'funk+disco', 'Modern Pop & Dance': 'pop+dance',
    'Indie & Dream Pop': 'indiepop', 'Mandopop & Cantopop Classics': 'chinesepop',
};

export function episodeArtists(plan: EpisodePlan, reserved = new Set<string>()): MusicCandidate[] {
    const { station, shift, angle, trackCount } = plan;
    if (!trackCount) return [];
    const count = trackCount + 2;
    if (angle.artists) {
        // 无处电台按故事选唱片，独立于三个类型台的曲库。
        return angle.artists.filter(artist => !reserved.has(artistKey(artist))).map(artist => ({
            artist, bucket: angle.question, usedLruFallback: isArtistProhibited(artist, station.id),
            rank: Math.random() * getArtistPreferenceMultiplier(station.id, artist),
        })).sort((a, b) => {
            if (a.usedLruFallback !== b.usedLruFallback) return a.usedLruFallback ? 1 : -1;
            return a.usedLruFallback
                ? getArtistLastPlayedAt(a.artist, station.id) - getArtistLastPlayedAt(b.artist, station.id)
                : b.rank - a.rank;
        }).slice(0, count);
    }

    return buildCandidatePool(station, shift, { count: count + reserved.size, buckets: angle.buckets })
        .filter(candidate => !reserved.has(artistKey(candidate.artist))).slice(0, count);
}

interface Selection {
    track: MusicTrack;
    bucket: string;
}

// 搜索、播出都使用同一条真实录音。只把短编号和唱片信息交给模型。
export class EpisodeMusic {
    private choices: Selection[] = [];
    private artists: MusicCandidate[];
    private reservedArtists = new Set<string>();
    private reservedTitles = new Set<string>();

    constructor(private plan: EpisodePlan, previous?: ShowTimeline) {
        // 当前台本里未开播的曲目只临时避让，不提前写入收听历史。
        if (previous?.metadata?.stationId === plan.station.id) {
            for (const block of previous.blocks) {
                if (block.type !== 'music' || !block.track) continue;
                this.reservedTitles.add(titleKey(block.track.name));
                block.track.artist.forEach(a => this.reservedArtists.add(artistKey(a)));
            }
        }
        this.artists = episodeArtists(plan, this.reservedArtists);
    }

    private accepts(track: MusicTrack, candidate?: MusicCandidate): boolean {
        const target = candidate && artistKey(candidate.artist);
        const station = this.plan.station.id;
        return Boolean(track.name && track.artist.length)
            && (!target || track.artist.some(a => artistKey(a) === target))
            && !this.reservedTitles.has(titleKey(track.name))
            && !isSongPlayed(track.name, station)
            && !track.artist.some(a => this.reservedArtists.has(artistKey(a))
                || (isArtistProhibited(a, station) && !(candidate?.usedLruFallback && artistKey(a) === target)));
    }

    private add(track: MusicTrack, bucket: string) {
        this.choices.push({ track, bucket });
        this.reservedTitles.add(titleKey(track.name));
        track.artist.forEach(a => this.reservedArtists.add(artistKey(a)));
    }

    private async addIndependent(indie: PlayableTrack[], bucket: string, signal: AbortSignal) {
        while (indie.length && !signal.aborted) {
            const [{ track, url }] = indie.splice(Math.floor(Math.random() * indie.length), 1);
            if (!this.accepts(track) || (track.duration && track.duration < this.plan.trackSeconds)) continue;
            const started = Date.now();
            const available = await canStream(url, signal);
            if (signal.aborted) return;
            reportSource(track.source, 'resolve', available, started);
            // 其他来源也在并行返回，需要再次确认歌手和曲目尚未使用。
            if (available && this.accepts(track)) {
                this.add(track, bucket);
                return;
            }
        }
    }

    async load(signal?: AbortSignal, preview?: (url: string, source: string) => void): Promise<void> {
        signal?.throwIfAborted();
        const { station, trackCount, angle, trackSeconds } = this.plan;
        if (!trackCount) return;
        // GD 第二批请求最快要等到第 10 秒，给网络留出余量。
        const timeout = AbortSignal.timeout(16_000);
        const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
        const { jamendoClientId, lastfmApiKey } = getSettings();
        const fresh = this.artists.filter(a => !a.usedLruFallback);
        const candidates = [...(fresh.length >= trackCount ? fresh : this.artists)];
        const seed = candidates[0];
        const bucket = angle.buckets?.find(b => b !== seed?.bucket) ?? angle.buckets?.[0] ?? angle.question;
        const genre = angle.tag ?? tags[bucket] ?? station.id;

        const lookup = async (candidate: MusicCandidate, warmup = false) => {
            const records = await searchMusicWithValidation(candidate.artist, warmup ? 2 : 1, 1, {
                signal: deadline, maxUrlChecks: 3, optionalExtra: warmup, sampleTop: 5,
                accept: track => this.accepts(track, candidate),
            });
            signal?.throwIfAborted();
            const [main, spare] = records;
            if (warmup && preview && spare && !deadline.aborted && spare.track.source !== 'jamendo'
                && titleKey(main.track.name) !== titleKey(spare.track.name) && this.accepts(spare.track, candidate)) {
                this.reservedTitles.add(titleKey(spare.track.name));
                preview(spare.url, spare.track.source);
            }
            if (main && this.accepts(main.track, candidate)) this.add(main.track, candidate.bucket);
        };

        // 发现和主曲库并行。即使 GD 一直排队到截止时刻，也能保留独立曲库的结果。
        const discover = async () => {
            const [related, indie] = await Promise.all([
                lastfmApiKey && seed ? similarArtists(seed.artist, deadline) : [],
                jamendoClientId ? discoverJamendo(genre, trackSeconds, deadline) : [],
            ]);
            const known = new Set(this.artists.map(a => artistKey(a.artist)));
            const guests = related.filter(name => !known.has(artistKey(name)) && !this.reservedArtists.has(artistKey(name))
                && !isArtistProhibited(name, station.id));
            const guest = guests[Math.floor(Math.random() * Math.min(5, guests.length))];
            if (trackCount > 2 || (trackCount === 2 && (!guest || Math.random() < 0.5))) {
                await this.addIndependent(indie, bucket, deadline);
            }
            return { guest, indie };
        };
        const initial = trackCount === 2 && (jamendoClientId || lastfmApiKey) ? 1 : Math.min(trackCount, 2);
        const [{ guest, indie }] = await Promise.all([
            discover(),
            Promise.all(candidates.splice(0, initial).map((a, i) => lookup(a, !!preview && i === 0))),
        ]);
        signal?.throwIfAborted();
        if (guest && seed && !this.reservedArtists.has(artistKey(guest))) {
            candidates.unshift({ artist: guest, bucket: seed.bucket, usedLruFallback: false });
        }

        // 达到节目所需数量即停止。已通过验证的独立录音也可以在 GD 不可用时补足整期。
        while (!deadline.aborted && this.targetCount < trackCount && candidates.length) {
            const batch = candidates.splice(0, Math.min(2, trackCount - this.targetCount));
            await Promise.all(batch.map(a => lookup(a)));
        }
        signal?.throwIfAborted();
        while (!deadline.aborted && indie.length && this.targetCount < trackCount) {
            await this.addIndependent(indie, bucket, deadline);
        }
        signal?.throwIfAborted();
    }

    // 每首来自不同艺人，且避免同名曲以另一个版本重复占位。
    get available(): Selection[] {
        return this.choices.slice(0, this.plan.trackCount);
    }

    /** 写稿失败时仍然可以按选题播出已核验的唱片，不能临时改搜通用氛围词。 */
    backupSet(): MusicBlock[] {
        return this.available.map(({ track, bucket }) => this.toBlock(track, bucket));
    }

    get targetCount(): number {
        return this.available.length;
    }

    describe(): string {
        if (!this.targetCount) return '本期纯口播，不写 music 块，不报歌名或预告放歌。';
        return [
            '备选唱片（已查到音源，编号用于 music.search，编号绝不念出来）',
            ...this.choices.map(({ track, bucket }, i) =>
                'M' + (i + 1) + ' · ' + track.artist.join(' / ') + '《' + track.name + '》' +
                (track.album ? ' 专辑《' + track.album + '》' : '') + (this.plan.angle.buckets ? ' · ' + bucket : '') +
                (track.lyricId ? ' · lyric_id=' + track.lyricId + ' source=' + track.source : '')),
            '只挑服务于同一个听点的曲目，每位艺人一次。两种风格都有合适的录音时做一次对照。歌名和专辑不代表你听过录音，拿不准的细节改成邀请听众一起找，别编造录音轶事、歌词和精确秒数。',
        ].join('\n');
    }

    resolve(block: MusicBlock): MusicBlock | undefined {
        const query = block.search?.trim();
        const index = /^M\d+$/i.test(query) ? Number(query.slice(1)) - 1 : -1;
        const choice = this.choices[index] ?? this.choices.find(({ track }) => {
            if (block.source && block.source !== track.source) return false;
            if (block.trackId) return String(track.id) === String(block.trackId)
                && (!!block.source || this.choices.filter(c => c.track.id === track.id).length === 1);
            return track.name === query && (!block.artist || track.artist.some(a => artistKey(a) === artistKey(block.artist!)));
        });
        if (!choice) return;
        return this.toBlock(choice.track, choice.bucket);
    }

    private toBlock(track: MusicTrack, bucket: string): MusicBlock {
        return {
            type: 'music', id: '', action: 'play',
            search: track.artist.join(', ') + ' - ' + track.name,
            trackId: track.id, source: track.source, artist: track.artist.join(', '),
            track, bucket, duration: this.plan.trackSeconds,
        };
    }
}
