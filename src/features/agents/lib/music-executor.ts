/**
 * Music Executor - 音乐执行模块
 * 处理 MusicBlock 的准备和执行
 */

import { MusicBlock, MusicControlBlock } from '@shared/types/radio-core';
import { ttsAgent } from '@features/tts/lib/tts-agent';
import { audioMixer } from '@shared/services/audio-service/mixer';
import { radioMonitor } from '@shared/services/monitor-service';
import { globalState } from '@shared/stores/global-state';
import { searchMusic, getMusicUrl, getLyrics, getAlbumArt, IGDMusicTrack } from '@features/music-search/lib/gd-music-service';
import { recordSong, isSongPlayed } from '@features/history-tracking/lib/history-manager';
import { addProhibitedArtist, isArtistProhibited } from '@features/music-search/lib/diversity-manager';
import { AUDIO } from '@shared/utils/constants';
import { DirectorState } from './director-types';

/**
 * 可中断等待：在等待期间每 200ms 检查停止/切歌标志
 */
async function interruptibleDelay(
    state: DirectorState,
    ms: number,
    delay: (ms: number) => Promise<void>
): Promise<boolean> {
    const step = 200;
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        if (!state.isRunning || state.skipRequested) {
            return false; // 被中断
        }
        await delay(Math.min(step, deadline - Date.now()));
    }
    return state.isRunning && !state.skipRequested;
}

/**
 * 从搜索结果中挑选最匹配且未重复/未禁播的曲目（替代盲取 tracks[0]）
 */
function pickBestTrack(tracks: IGDMusicTrack[], block: MusicBlock): IGDMusicTrack | null {
    if (tracks.length === 0) return null;

    // 1. 优先匹配已指定的 trackId
    if (block.trackId) {
        const byId = tracks.find(t => String(t.id) === String(block.trackId));
        if (byId) return byId;
    }

    const targetArtist = block.artist?.trim().toLowerCase();

    // 2. 过滤掉禁播歌手与近期已播歌曲
    const freshTracks = tracks.filter(t => {
        const artistBanned = t.artist.some(a => isArtistProhibited(a));
        const songPlayed = isSongPlayed(t.name);
        return !artistBanned && !songPlayed;
    });
    const pool = freshTracks.length > 0 ? freshTracks : tracks;

    // 3. 若指定了 artist，优先命中对应歌手
    if (targetArtist) {
        const byArtist = pool.find(t =>
            t.artist.some(a =>
                a.toLowerCase().includes(targetArtist) || targetArtist.includes(a.toLowerCase())
            )
        );
        if (byArtist) return byArtist;
    }

    return pool[0];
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

/**
 * 续期音乐 URL（如果即将过期）
 */
export async function renewMusicUrlIfNeeded(
    state: DirectorState,
    block: MusicBlock
): Promise<void> {
    const cached = state.musicUrlCache.get(block.search);
    if (!cached) return;

    const age = Date.now() - cached.cachedAt;
    const remainingMs = state.MUSIC_URL_TTL_MS - age;
    if (remainingMs >= 5 * 60 * 1000) return;

    const track = state.musicCache.get(block.search);
    if (!track) return;

    try {
        const newUrl = await getMusicUrl(track.id, 320, track.source);
        if (newUrl) {
            state.musicUrlCache.set(block.search, { url: newUrl, cachedAt: Date.now() });
            radioMonitor.log('DIRECTOR', `Music URL renewed: ${block.search}`, 'info');
        }
    } catch (err) {
        radioMonitor.log('DIRECTOR', `Failed to renew URL: ${err}`, 'warn');
    }
}

/**
 * 预处理音乐块
 */
export async function prepareMusicBlock(
    state: DirectorState,
    block: MusicBlock,
    delay: (ms: number) => Promise<void>
): Promise<void> {
    if (state.musicDataCache.has(block.search)) {
        radioMonitor.log('DIRECTOR', `Music cache hit (RAM): ${block.search}`, 'trace');
        return;
    }

    let cachedUrl = state.musicUrlCache.get(block.search);
    let urlToDownload = cachedUrl?.url;

    try {
        if (!state.musicCache.has(block.search)) {
            if (block.trackId && block.source) {
                // 优先直接复用 search_music 已验证的曲目，避免重新搜并盲取 tracks[0]
                state.musicCache.set(block.search, {
                    id: block.trackId,
                    name: block.search,
                    artist: block.artist ? [block.artist] : [],
                    album: '',
                    picId: '',
                    lyricId: '',
                    source: block.source
                });
            } else {
                radioMonitor.log('DIRECTOR', `Searching music: ${block.search}`, 'info');
                const tracks = await searchMusic(block.search);
                const chosen = pickBestTrack(tracks, block);
                if (chosen) {
                    state.musicCache.set(block.search, chosen);
                } else {
                    radioMonitor.log('DIRECTOR', `Music not found: ${block.search}`, 'warn');
                    return;
                }
            }
        }

        const track = state.musicCache.get(block.search)!;

        await renewMusicUrlIfNeeded(state, block);
        cachedUrl = state.musicUrlCache.get(block.search);
        urlToDownload = cachedUrl?.url;

        if (cachedUrl) {
            const age = Date.now() - cachedUrl.cachedAt;
            if (age >= state.MUSIC_URL_TTL_MS) {
                state.musicUrlCache.delete(block.search);
                urlToDownload = undefined;
                radioMonitor.log('DIRECTOR', `Music URL expired, re-fetching...`, 'info');
            }
        }

        if (!urlToDownload) {
            const [newUrl, lyrics, albumArt] = await Promise.all([
                getMusicUrl(track.id, 320, track.source),
                track.lyricId ? getLyrics(track.lyricId, track.source) : Promise.resolve(null),
                track.picId ? getAlbumArt(track.picId, 500, track.source) : Promise.resolve(null)
            ]);

            if (newUrl) {
                urlToDownload = newUrl;
                state.musicUrlCache.set(block.search, { url: newUrl, cachedAt: Date.now() });
            }

            // 缓存专辑封面 URL
            if (albumArt) {
                state.musicCoverCache.set(block.search, albumArt);
            }

            // 无论是否有歌词，都记录已播歌曲和禁播歌手
            recordSong(track.name, track.artist.join(', '));
            for (const artistName of track.artist) {
                addProhibitedArtist(artistName);
            }

            if (lyrics?.lyric) {
                const cleanLyrics = parseLrcToText(lyrics.lyric);
                globalState.addRecentlyPlayedSong({
                    name: track.name,
                    artist: track.artist.join(', '),
                    lyrics: cleanLyrics.slice(0, 500)
                });
            }
        }

        if (urlToDownload) {
            const MAX_RETRIES = 3;
            for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
                try {
                    radioMonitor.log('DIRECTOR', `Downloading music (attempt ${attempt}/${MAX_RETRIES}): ${track.name}...`, 'info');

                    const response = await fetch(urlToDownload);
                    if (!response.ok) throw new Error(`Download failed: ${response.status}`);

                    const blob = await response.blob();
                    state.musicDataCache.set(block.search, blob);

                    radioMonitor.log('DIRECTOR', `✓ Music downloaded: ${track.name} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`, 'info');
                    break;
                } catch (err) {
                    if (attempt < MAX_RETRIES) {
                        const delayMs = 1000 * Math.pow(2, attempt - 1);
                        radioMonitor.log('DIRECTOR', `Download failed (attempt ${attempt}/${MAX_RETRIES}): ${block.search} - ${err}. Retry in ${delayMs}ms...`, 'warn');
                        await delay(delayMs);
                    } else {
                        radioMonitor.log('DIRECTOR', `✗ All retries failed: ${block.search} - ${err}`, 'error');
                    }
                }
            }
        } else {
            radioMonitor.log('DIRECTOR', `✗ Failed to get URL for: ${track.name}`, 'warn');
        }

    } catch (error) {
        radioMonitor.log('DIRECTOR', `✗ Music preload failed: ${block.search} - ${error}`, 'error');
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
    try {
        // 1. 先生成介绍词 TTS
        let introAudio: ArrayBuffer | null = null;
        if (block.intro) {
            try {
                const result = await ttsAgent.generateSpeech(
                    block.intro.text,
                    block.intro.speaker,
                    { mood: block.intro.mood }
                );
                if (result.success && result.audioData) {
                    introAudio = result.audioData;
                }
            } catch (e) {
                console.warn('[Director] Intro TTS generation failed:', e);
            }
        }

        const playIntroOverlay = async () => {
            if (introAudio) {
                await audioMixer.overlayVoice(introAudio);
            }
        };

        // 2. 优先播放已下载的 Blob
        const cachedData = state.musicDataCache.get(block.search);
        if (cachedData) {
            const blobUrl = URL.createObjectURL(cachedData);
            radioMonitor.log('DIRECTOR', `Playing cached music (Blob): ${block.search}`, 'info');
            let shouldRevokeUrl = true;

            const result = await audioMixer.playMusic(blobUrl, {
                fadeIn: block.fadeIn ?? AUDIO.MUSIC_DEFAULT_FADE_IN,
                format: 'mp3',
                html5: true
            });

            if (result.success) {
                shouldRevokeUrl = false;

                // 发送带元数据的音乐播放事件
                const track = state.musicCache.get(block.search);
                const coverUrl = state.musicCoverCache.get(block.search) || null;
                if (track) {
                    radioMonitor.emitMusicScript(
                        track.name,
                        track.artist.join(', '),
                        track.album,
                        coverUrl,
                        block.id
                    );
                }

                await playIntroOverlay();
                globalState.addTrack(block.search);

                if (block.duration) {
                    const completed = await interruptibleDelay(state, block.duration * 1000, delay);
                    if (completed) {
                        await audioMixer.fadeMusic(0, 2000);
                        audioMixer.stopMusic();
                        audioMixer.setMusicVolume(AUDIO.MUSIC_DEFAULT_VOLUME);
                    }
                    URL.revokeObjectURL(blobUrl);
                } else {
                    setTimeout(() => URL.revokeObjectURL(blobUrl), 30 * 60 * 1000);
                }
                return;
            }

            radioMonitor.log('DIRECTOR', `Cached music playback failed: ${block.search} - ${result.error}`, 'error');
            if (shouldRevokeUrl) {
                URL.revokeObjectURL(blobUrl);
            }
            radioMonitor.log('DIRECTOR', `Fallback to live search: ${block.search}`, 'warn');
        } else {
            radioMonitor.log('DIRECTOR', `Music not cached, fallback to live search: ${block.search}`, 'warn');
        }

        // 3. 降级：实时搜索 + 多候选容错（最多尝试 3 首可播放曲目，减少因曲库版权/断链导致的静音）
        const candidateTracks: IGDMusicTrack[] = [];
        const cachedTrack = state.musicCache.get(block.search);
        if (cachedTrack) {
            candidateTracks.push(cachedTrack);
        }

        const searchedTracks = await searchMusic(block.search, 8);
        for (const t of searchedTracks) {
            if (!candidateTracks.some(existing => String(existing.id) === String(t.id) && existing.source === t.source)) {
                candidateTracks.push(t);
            }
        }

        if (candidateTracks.length === 0) {
            radioMonitor.log('DIRECTOR', `Music not found: ${block.search}`, 'warn');
            return;
        }

        // 将最佳匹配置顶，最多依次尝试 3 个候选
        const best = pickBestTrack(candidateTracks, block);
        const orderedCandidates = best
            ? [best, ...candidateTracks.filter(t => t !== best)].slice(0, 3)
            : candidateTracks.slice(0, 3);

        let track: IGDMusicTrack | null = null;
        for (const candidate of orderedCandidates) {
            const url = await getMusicUrl(candidate.id, 320, candidate.source);
            if (!url) continue;

            radioMonitor.log('DIRECTOR', `Playing music (live): ${candidate.name}`, 'info');
            const playResult = await audioMixer.playMusic(url, {
                fadeIn: block.fadeIn ?? AUDIO.MUSIC_DEFAULT_FADE_IN
            });

            if (playResult.success) {
                track = candidate;
                state.musicCache.set(block.search, candidate);
                state.musicUrlCache.set(block.search, { url, cachedAt: Date.now() });
                break;
            }
            radioMonitor.log('DIRECTOR', `Track failed (${candidate.name}): ${playResult.error}, trying next...`, 'warn');
        }

        if (!track) {
            radioMonitor.log('DIRECTOR', `All fallback tracks failed for: ${block.search}`, 'error');
            return;
        }

        // 发送带元数据的音乐播放事件
        let coverUrl = state.musicCoverCache.get(block.search) || null;
        // 如果还没有封面，尝试获取
        if (!coverUrl && track.picId) {
            try {
                coverUrl = await getAlbumArt(track.picId, 500, track.source);
                if (coverUrl) {
                    state.musicCoverCache.set(block.search, coverUrl);
                }
            } catch {
                // 忽略封面获取失败
            }
        }
        radioMonitor.emitMusicScript(
            track.name,
            track.artist.join(', '),
            track.album,
            coverUrl,
            block.id
        );

        await playIntroOverlay();
        globalState.addTrack(block.search);
        recordSong(track.name, track.artist.join(', '));
        for (const artistName of track.artist) {
            addProhibitedArtist(artistName);
        }

        if (block.duration) {
            const completed = await interruptibleDelay(state, block.duration * 1000, delay);
            if (completed) {
                await audioMixer.fadeMusic(0, 2000);
                audioMixer.stopMusic();
                audioMixer.setMusicVolume(AUDIO.MUSIC_DEFAULT_VOLUME);
            }
        }
    } catch (err) {
        radioMonitor.log('DIRECTOR', `executeMusicBlock error: ${err}`, 'error');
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
