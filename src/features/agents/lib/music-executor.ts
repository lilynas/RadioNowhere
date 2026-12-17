/**
 * Music Executor - 音乐执行模块
 * 处理 MusicBlock 的准备和执行
 */

import { MusicBlock, MusicControlBlock } from '@shared/types/radio-core';
import { ttsAgent } from '@features/tts/lib/tts-agent';
import { audioMixer } from '@shared/services/audio-service/mixer';
import { radioMonitor } from '@shared/services/monitor-service';
import { globalState } from '@shared/stores/global-state';
import {
    alternateRecording, getMusicUrl, getLyrics, getAlbumArt, searchMusicWithValidation,
} from '@features/music-search/lib/music-service';
import { reportSource } from '@features/music-search/lib/source-health';
import { audioFormat, artistKey, type MusicTrack } from '@features/music-search/lib/music-provider';
import { recordSong, isSongPlayed } from '@features/history-tracking/lib/history-manager';
import { addProhibitedArtist, isArtistProhibited } from '@features/music-search/lib/diversity-manager';
import { AUDIO } from '@shared/utils/constants';
import { DirectorState, musicBlockKey } from './director-types';

// 对已有台本使用原始来源和 ID。只有旧版纯关键词块需要重新检索。
async function findTrack(state: DirectorState, block: MusicBlock, signal: AbortSignal): Promise<MusicTrack | undefined> {
    const known = state.musicCache.get(musicBlockKey(block)) ?? block.track;
    if (known) return known;
    if (block.trackId && block.source) {
        return {
            id: block.trackId, name: block.search, source: block.source,
            artist: block.artist ? [block.artist] : [], album: '', picId: '', lyricId: '',
        };
    }
    const station = state.context?.timeline.metadata?.stationId;
    const [match] = await searchMusicWithValidation(block.search, 1, 1, {
        signal, maxUrlChecks: 3,
        accept: t => (!block.artist || t.artist.some(a => artistKey(a) === artistKey(block.artist!)))
            && !isSongPlayed(t.name, station) && !t.artist.some(a => isArtistProhibited(a, station)),
    });
    return match?.track;
}

/**
 * 解析 LRC 格式歌词为纯文本
 */
export function parseLrcToText(lrc: string): string {
    return lrc
        .split('\n')
        .map(line => line.replace(/\[\d{2}:\d{2}(\.\d+)?\]/g, '').trim())
        .filter(line => line.length > 0)
        .join('\n');
}

// 地址由各提供方在内存中缓存，预加载和播放都使用同一份。避免为每首歌下载整个 Blob。
export async function prepareMusicBlock(
    state: DirectorState, block: MusicBlock,
): Promise<void> {
    const key = musicBlockKey(block);
    if ((state.musicReadyUntil.get(key) ?? 0) > Date.now()) return;
    const signal = state.musicAbort.signal;
    const track = await findTrack(state, block, signal);
    if (signal.aborted) return;
    if (!track) {
        state.musicReadyUntil.set(key, Date.now() + 30_000);
        return;
    }
    const url = await getMusicUrl(track.id, 320, track.source, signal);
    if (signal.aborted) return;
    state.musicCache.set(key, track);
    // 失败时由播放路径作一次有界重试，避免预加载 worker 每两秒反复搜歌。
    state.musicReadyUntil.set(key, Date.now() + (url ? 5 * 60_000 : 30_000));
    if (!url || !track.picId || track.coverUrl) return;
    const coverUrl = await getAlbumArt(track.picId, 500, track.source, signal);
    if (coverUrl && !signal.aborted && state.musicCache.get(key) === track) {
        state.musicCache.set(key, { ...track, coverUrl });
    }
}

/**
 * 执行音乐块
 */
export async function executeMusicBlock(
    state: DirectorState,
    block: MusicBlock,
    delay: (ms: number) => Promise<void>
): Promise<void> {
    const session = state.currentSessionId;
    const active = () => state.isRunning && !state.skipRequested && session === state.currentSessionId;
    const stationId = state.context?.timeline.metadata?.stationId;
    let ended = false;
    const playback = {
        fadeIn: block.fadeIn ?? AUDIO.MUSIC_DEFAULT_FADE_IN,
        onEnd: () => { ended = true; },
    };
    const signal = state.musicAbort.signal;
    const key = musicBlockKey(block);

    try {
        const intro = block.intro && await ttsAgent.generateSpeech(block.intro.text, block.intro.speaker, {
            mood: block.intro.mood, voiceName: block.intro.voiceName,
        });
        if (!active()) return;
        let track = await findTrack(state, block, signal);
        if (!track || !active()) return;
        const start = async (url: string, source: string) => {
            if (!active() || signal.aborted) return false;
            ended = false;
            const startedAt = Date.now();
            const result = await audioMixer.playMusic(url, {
                ...playback, html5: true, format: audioFormat(url, source), timeoutMs: 8000,
            });
            if (active() && !signal.aborted) reportSource(source, 'play', result.success, startedAt);
            return result.success;
        };

        const url = await getMusicUrl(track.id, 320, track.source, signal);
        let started = !!url && await start(url, track.source);
        if (!started && active() && url) {
            // 旧签名失效时强制刷新一次。相同的失效地址不反复尝试。
            const fresh = await getMusicUrl(track.id, 320, track.source, signal, true);
            if (fresh && fresh !== url) started = await start(fresh, track.source);
        }
        if (!started && active() && !signal.aborted) {
            const alt = await alternateRecording(track, AbortSignal.any([signal, AbortSignal.timeout(6000)]));
            if (alt && await start(alt.url, alt.track.source)) {
                track = alt.track;
                started = true;
            }
        }
        if (!active() || signal.aborted) return;
        if (!started) {
            radioMonitor.log('DIRECTOR', '音源不可用，跳过 ' + block.search, 'warn');
            return;
        }
        state.musicCache.set(key, track);
        recordSong(track.name, track.artist.join(', '), stationId, block.bucket);
        track.artist.forEach(artist => addProhibitedArtist(artist, stationId));
        globalState.addTrack(block.search);
        radioMonitor.emitMusicScript(track.name, track.artist.join(', '), track.album,
            track.coverUrl ?? null, block.id, track);
        if (track.lyricId) {
            const current = track;
            void getLyrics(track.lyricId, track.source, signal).then(lyrics => {
                if (!lyrics?.lyric || !active() || signal.aborted) return;
                globalState.addRecentlyPlayedSong({
                    name: current.name, artist: current.artist.join(', '),
                    lyrics: parseLrcToText(lyrics.lyric).slice(0, 500),
                });
            });
        }

        if (intro?.success && intro.audioData) await audioMixer.overlayVoice(intro.audioData);
        // 曲目比计划短时立即接回主持人，暂停不消耗可听时长。
        let remaining = (block.duration ?? Infinity) * 1000;
        while (active() && !ended && remaining > 0) {
            const playing = !state.context?.isPaused;
            const before = Date.now();
            await delay(Math.min(200, remaining));
            if (playing) remaining -= Date.now() - before;
        }
        if (!active()) return;
        if (!ended) await audioMixer.fadeMusic(0, 2000);
        if (active()) {
            audioMixer.stopMusic();
            audioMixer.setMusicVolume(AUDIO.MUSIC_DEFAULT_VOLUME);
        }
    } catch (err) {
        radioMonitor.log('DIRECTOR', '音乐播放失败 ' + err, 'error');
    }
}

/**
 * 执行音乐控制块
 */
export async function executeMusicControlBlock(
    block: MusicControlBlock,
    _delay: (ms: number) => Promise<void>
): Promise<void> {
    void _delay;

    switch (block.action) {
        case 'pause':
            audioMixer.pauseMusic();
            break;
        case 'resume':
            audioMixer.resumeMusic();
            break;
        case 'fade_out':
            await audioMixer.fadeMusic(0, block.fadeDuration || 2000);
            break;
        case 'fade_in':
            await audioMixer.fadeMusic(block.targetVolume || 0.7, block.fadeDuration || 2000);
            break;
        case 'stop':
            audioMixer.stopMusic();
            break;
    }
}
