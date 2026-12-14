/**
 * Audio Mixer - 多轨音频控制器
 * 使用 Web Audio API 实现音乐+语音叠加播放
 */

import { Howl, Howler } from 'howler';
import { AUDIO } from '@shared/utils/constants';

// ================== Types ==================

interface AudioTrackState {
    isPlaying: boolean;
    volume: number;
    currentSource: string | null;
}

// ================== PCM to WAV Conversion ==================

/**
 * 将 Gemini TTS 返回的 PCM 数据转换为 WAV 格式
 * Gemini 返回: audio/L16;codec=pcm;rate=24000 (16-bit signed PCM, 24kHz, mono)
 */
function pcmToWav(pcmData: ArrayBuffer, sampleRate = 24000): ArrayBuffer {
    const numChannels = 1;  // Mono
    const bitsPerSample = 16;
    const bytesPerSample = bitsPerSample / 8;
    const blockAlign = numChannels * bytesPerSample;
    const byteRate = sampleRate * blockAlign;
    const dataSize = pcmData.byteLength;

    // WAV header is 44 bytes
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    // RIFF header
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(view, 8, 'WAVE');

    // fmt chunk
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);           // Chunk size
    view.setUint16(20, 1, true);            // Audio format (1 = PCM)
    view.setUint16(22, numChannels, true);  // Num channels
    view.setUint32(24, sampleRate, true);   // Sample rate
    view.setUint32(28, byteRate, true);     // Byte rate
    view.setUint16(32, blockAlign, true);   // Block align
    view.setUint16(34, bitsPerSample, true);// Bits per sample

    // data chunk
    writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);

    // Copy PCM data
    const pcmView = new Uint8Array(pcmData);
    const wavView = new Uint8Array(buffer);
    wavView.set(pcmView, 44);

    return buffer;
}

function writeString(view: DataView, offset: number, str: string): void {
    for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
    }
}

type DetectedAudioFormat = 'wav' | 'mp3' | 'ogg' | 'pcm';

/**
 * 通过文件头魔数检测音频格式
 * - RIFF -> wav
 * - ID3 或 MPEG frame sync (0xFF 0xE0+) -> mp3
 * - OggS -> ogg
 * - 其他默认视为 Gemini 返回的 24kHz 16-bit PCM
 */
export function detectAudioFormat(data: ArrayBuffer): DetectedAudioFormat {
    if (data.byteLength < 4) return 'pcm';
    const bytes = new Uint8Array(data, 0, 4);

    // "RIFF"
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
        return 'wav';
    }
    // "ID3" or MP3 frame sync (11 set bits: 0xFF, 0xE0+)
    if (
        (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
        (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
    ) {
        return 'mp3';
    }
    // "OggS"
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
        return 'ogg';
    }

    return 'pcm';
}

// ================== Audio Mixer Class ==================

export class AudioMixer {
    private musicHowl: Howl | null = null;
    private voiceHowl: Howl | null = null;

    private musicVolume: number = AUDIO.MUSIC_DEFAULT_VOLUME;
    private voiceVolume: number = AUDIO.VOICE_DEFAULT_VOLUME;
    private masterVolume: number = AUDIO.MASTER_DEFAULT_VOLUME;

    private fadeInterval: NodeJS.Timeout | null = null;
    private pendingFadeResolve: (() => void) | null = null;
    private voiceToken = 0;

    // 暂停状态跟踪 - 用于 resumeAll 只恢复真正被暂停的音轨
    private wasMusicPlaying: boolean = false;
    private wasVoicePlaying: boolean = false;

    constructor() {
        Howler.volume(this.masterVolume);
    }

    // ================== 音乐控制 ==================

    /**
     * 播放音乐（带超时）
     */
    async playMusic(
        url: string,
        options?: { fadeIn?: number; format?: string; html5?: boolean; startOffsetSec?: number }
    ): Promise<{ success: boolean; error?: string }> {
        const LOAD_TIMEOUT = AUDIO.MUSIC_LOAD_TIMEOUT;

        return new Promise((resolve) => {
            // 停止当前音乐
            if (this.musicHowl) {
                this.musicHowl.unload();
                this.musicHowl = null;
            }

            const startVolume = options?.fadeIn ? 0 : this.musicVolume;
            let timeoutId: NodeJS.Timeout | null = null;
            let resolved = false;

            const cleanup = () => {
                if (timeoutId) {
                    clearTimeout(timeoutId);
                    timeoutId = null;
                }
            };

            const finish = (result: { success: boolean; error?: string }) => {
                if (resolved) return;
                resolved = true;
                cleanup();
                resolve(result);
            };

            // 设置超时
            timeoutId = setTimeout(() => {
                console.warn('[AudioMixer] Music load timeout:', url);
                if (this.musicHowl) {
                    this.musicHowl.unload();
                    this.musicHowl = null;
                }
                finish({ success: false, error: 'timeout' });
            }, LOAD_TIMEOUT);

            this.musicHowl = new Howl({
                src: [url],
                format: options?.format ? [options.format] : undefined, // 显式指定格式（用于 Blob URL）
                html5: options?.html5 ?? false, // 默认为 false (Web Audio API)，但允许强制使用 HTML5 Audio (Blob/长音频)
                preload: true,
                volume: startVolume,
                onload: () => {
                    if (resolved) return;
                    console.log('[AudioMixer] Music fully loaded, starting playback');

                    try {
                        const howl = this.musicHowl;
                        if (howl) {
                            const desiredOffset = options?.startOffsetSec && options.startOffsetSec > 0
                                ? Math.min(options.startOffsetSec, Math.max(0, (howl.duration() || 0) - 20))
                                : 0;

                            howl.play();

                            if (desiredOffset > 2) {
                                howl.seek(desiredOffset);
                                // 1.5s 内校验 seek 是否生效，若不支持 Range/seek 则降级从头淡入
                                setTimeout(() => {
                                    if (this.musicHowl !== howl || !howl.playing()) return;
                                    const pos = Number(howl.seek());
                                    if (!Number.isFinite(pos) || pos < 1) {
                                        howl.seek(0);
                                        if (options?.fadeIn) {
                                            void this.fadeMusic(this.musicVolume, options.fadeIn);
                                        }
                                    }
                                }, 1500);
                            }

                            if (options?.fadeIn) {
                                void this.fadeMusic(this.musicVolume, options.fadeIn);
                            }
                        }
                    } catch (e) {
                        console.error('[AudioMixer] Music play start error:', e, url);
                    }

                    finish({ success: true });
                },
                onloaderror: (_, error) => {
                    console.error('[AudioMixer] Music load error:', error, url);
                    if (this.musicHowl) {
                        this.musicHowl.unload();
                        this.musicHowl = null;
                    }
                    finish({ success: false, error: String(error) });
                },
                onend: () => {
                    // 音乐播放结束
                }
            });

            // 确保开始加载（并在 onload 中触发播放）
            this.musicHowl.load();
        });
    }

    /**
     * 暂停音乐
     */
    pauseMusic(): void {
        this.musicHowl?.pause();
    }

    /**
     * 继续播放音乐
     */
    resumeMusic(): void {
        this.musicHowl?.play();
    }

    /**
     * 停止音乐
     */
    stopMusic(): void {
        this.musicHowl?.stop();
        this.musicHowl?.unload();
        this.musicHowl = null;
    }

    /**
     * 音乐淡入淡出
     */
    fadeMusic(targetVolume: number, duration: number): Promise<void> {
        return new Promise((resolve) => {
            // 清除之前的 fade，并确保旧 Promise 正常 resolve 避免泄漏
            if (this.fadeInterval) {
                clearInterval(this.fadeInterval);
                this.fadeInterval = null;
            }
            if (this.pendingFadeResolve) {
                const prevResolve = this.pendingFadeResolve;
                this.pendingFadeResolve = null;
                prevResolve();
            }

            const clampedTarget = Math.max(0, Math.min(1, targetVolume));

            if (!this.musicHowl) {
                resolve();
                return;
            }

            if (duration <= 0) {
                this.musicHowl.volume(clampedTarget);
                this.musicVolume = clampedTarget;
                resolve();
                return;
            }

            const startVolume = this.musicHowl.volume() as number;
            const volumeDiff = clampedTarget - startVolume;
            const steps = Math.max(1, Math.round(duration / 50)); // 每 50ms 一步
            const stepSize = volumeDiff / steps;
            let currentStep = 0;

            this.pendingFadeResolve = resolve;

            this.fadeInterval = setInterval(() => {
                currentStep++;
                const newVolume = startVolume + (stepSize * currentStep);
                this.musicHowl?.volume(Math.max(0, Math.min(1, newVolume)));

                if (currentStep >= steps || !this.musicHowl) {
                    if (this.fadeInterval) {
                        clearInterval(this.fadeInterval);
                        this.fadeInterval = null;
                    }
                    this.musicHowl?.volume(clampedTarget);
                    this.musicVolume = clampedTarget;
                    const done = this.pendingFadeResolve;
                    this.pendingFadeResolve = null;
                    done?.();
                }
            }, 50);
        });
    }

    /**
     * 设置音乐音量
     */
    setMusicVolume(volume: number): void {
        this.musicVolume = volume;
        this.musicHowl?.volume(volume);
    }

    /**
     * 获取音乐状态
     */
    getMusicState(): AudioTrackState {
        return {
            isPlaying: this.musicHowl?.playing() || false,
            volume: this.musicVolume,
            currentSource: null
        };
    }

    private voiceResolve: (() => void) | null = null; // 用于中断时立即 resolve

    /**
     * 播放收音机调频白噪音（纯 Web Audio API 合成，无需外部音频文件）
     */
    async playRadioStatic(durationMs: number = 450): Promise<void> {
        if (typeof window === 'undefined') return;

        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;

        try {
            const ctx = Howler.ctx || new AudioCtx();
            if (ctx.state === 'suspended') {
                await ctx.resume().catch(() => undefined);
            }

            const durationSec = Math.max(0.1, durationMs / 1000);
            const bufferSize = Math.floor(ctx.sampleRate * durationSec);
            const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
            const data = buffer.getChannelData(0);

            // 生成模拟 FM 调频白噪音 + 轻微噼啪感
            for (let i = 0; i < bufferSize; i++) {
                const crackle = Math.random() > 0.996 ? (Math.random() * 2 - 1) * 0.9 : 0;
                data[i] = (Math.random() * 2 - 1) * 0.25 + crackle;
            }

            const source = ctx.createBufferSource();
            source.buffer = buffer;

            const bandpass = ctx.createBiquadFilter();
            bandpass.type = 'bandpass';
            bandpass.frequency.value = 1800;
            bandpass.Q.value = 0.8;

            const gain = ctx.createGain();
            const now = ctx.currentTime;
            const peak = Math.min(0.35, this.masterVolume * 0.35);
            gain.gain.setValueAtTime(0.001, now);
            gain.gain.linearRampToValueAtTime(peak, now + 0.05);
            gain.gain.setValueAtTime(peak, now + Math.max(0.06, durationSec - 0.1));
            gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

            source.connect(bandpass);
            bandpass.connect(gain);
            gain.connect(ctx.destination);

            source.start(now);
            source.stop(now + durationSec);

            await new Promise(resolve => setTimeout(resolve, durationMs));
        } catch (err) {
            console.warn('[AudioMixer] playRadioStatic failed:', err);
        }
    }

    /**
     * 使用 Web Audio API 播放带电话音质滤镜（300Hz-3400Hz 带通 + 轻微削波）的语音
     */
    private async playVoiceWithTelephoneFilter(blobData: ArrayBuffer, token: number): Promise<void> {
        const AudioCtx = typeof window !== 'undefined'
            ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
            : undefined;
        if (!AudioCtx) return;

        const ctx = Howler.ctx || new AudioCtx();
        if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => undefined);
        }

        const decoded = await ctx.decodeAudioData(blobData.slice(0));
        if (token !== this.voiceToken) return;

        await new Promise<void>((resolve) => {
            const source = ctx.createBufferSource();
            source.buffer = decoded;

            const highpass = ctx.createBiquadFilter();
            highpass.type = 'highpass';
            highpass.frequency.value = 300;

            const lowpass = ctx.createBiquadFilter();
            lowpass.type = 'lowpass';
            lowpass.frequency.value = 3400;

            // 轻微电话削波失真
            const shaper = ctx.createWaveShaper();
            const samples = 256;
            const curve = new Float32Array(samples);
            for (let i = 0; i < samples; i++) {
                const x = (i * 2) / samples - 1;
                curve[i] = Math.tanh(x * 2.2);
            }
            shaper.curve = curve;

            const gain = ctx.createGain();
            gain.gain.value = this.voiceVolume * this.masterVolume * 0.9;

            source.connect(highpass);
            highpass.connect(lowpass);
            lowpass.connect(shaper);
            shaper.connect(gain);
            gain.connect(ctx.destination);

            this.voiceResolve = () => {
                try { source.stop(); } catch { /* already stopped */ }
                resolve();
            };

            source.onended = () => {
                if (token === this.voiceToken) {
                    this.voiceResolve = null;
                    resolve();
                }
            };

            source.start();
        });
    }

    /**
     * 播放语音（从 ArrayBuffer）
     * 自动识别 WAV / MP3 / OGG / 原始 PCM（Gemini TTS）
     * 支持可选电话滤镜（用于夜话台听众热线 Call-In）
     */
    async playVoice(audioData: ArrayBuffer, options?: { telephone?: boolean }): Promise<void> {
        // 验证音频数据
        if (!audioData || audioData.byteLength < 100) {
            console.warn('[AudioMixer] Invalid audio data, skipping playback');
            return; // 静默跳过，不中断播放流程
        }

        const token = ++this.voiceToken;

        // 先确保上一个语音完全停止
        if (this.voiceHowl) {
            this.voiceHowl.stop();
            this.voiceHowl.unload();
            this.voiceHowl = null;
        }

        // 语音间隔小停顿（200ms）让过渡更自然
        await new Promise(r => setTimeout(r, 200));

        // 停顿期间若被 stopVoice / 新 playVoice 打断，直接退出
        if (token !== this.voiceToken) {
            return;
        }

        const detected = detectAudioFormat(audioData);
        let blobData: ArrayBuffer = audioData;
        let mimeType = 'audio/wav';
        let howlFormat = 'wav';

        if (detected === 'pcm') {
            blobData = pcmToWav(audioData);
            mimeType = 'audio/wav';
            howlFormat = 'wav';
        } else if (detected === 'mp3') {
            mimeType = 'audio/mpeg';
            howlFormat = 'mp3';
        } else if (detected === 'ogg') {
            mimeType = 'audio/ogg';
            howlFormat = 'ogg';
        }

        // 电话滤镜路径（失败时自动回退标准 Howler 播放）
        if (options?.telephone) {
            try {
                await this.playVoiceWithTelephoneFilter(blobData, token);
                return;
            } catch (err) {
                console.warn('[AudioMixer] Telephone filter failed, falling back to normal playback:', err);
                if (token !== this.voiceToken) return;
            }
        }

        return new Promise((resolve) => {
            try {
                const blob = new Blob([blobData], { type: mimeType });
                const url = URL.createObjectURL(blob);

                // 保存 resolve 以便 stopVoice 可以调用
                this.voiceResolve = () => {
                    URL.revokeObjectURL(url);
                    resolve();
                };

                this.voiceHowl = new Howl({
                    src: [url],
                    format: [howlFormat],
                    volume: this.voiceVolume,
                    onend: () => {
                        // 音频播完后增加 300ms 缓冲，防止末尾吞字
                        setTimeout(() => {
                            if (token === this.voiceToken) {
                                this.voiceResolve?.();
                                this.voiceResolve = null;
                            }
                        }, 300);
                    },
                    onstop: () => {
                        this.voiceResolve?.();
                        this.voiceResolve = null;
                    },
                    onloaderror: (_, error) => {
                        URL.revokeObjectURL(url);
                        console.warn('[AudioMixer] Voice decode failed, skipping:', error);
                        // 优雅处理：resolve 而不是 reject，避免中断播放流程
                        this.voiceResolve = null;
                        resolve();
                    }
                });

                this.voiceHowl.play();
            } catch (e) {
                console.warn('[AudioMixer] Voice conversion failed:', e);
                resolve(); // 优雅处理，继续播放下一段
            }
        });
    }

    /**
     * 停止语音
     */
    stopVoice(): void {
        this.voiceToken++;
        if (this.voiceHowl) {
            this.voiceHowl.stop(); // 这会触发 onstop 回调
            this.voiceHowl.unload();
            this.voiceHowl = null;
        } else if (this.voiceResolve) {
            const done = this.voiceResolve;
            this.voiceResolve = null;
            done();
        }
    }

    /**
     * 设置语音音量
     */
    setVoiceVolume(volume: number): void {
        this.voiceVolume = volume;
        this.voiceHowl?.volume(volume);
    }

    // ================== 叠加播放 ==================

    /**
     * 叠加播放语音（在音乐上层）
     * 自动降低音乐音量，语音结束后恢复
     */
    async overlayVoice(
        audioData: ArrayBuffer,
        options?: {
            musicVolumeDuringVoice?: number;
            fadeDuration?: number;
        }
    ): Promise<void> {
        const {
            musicVolumeDuringVoice = 0.2,
            fadeDuration = 500
        } = options || {};

        // 1. 如果有音乐在播放，降低音量
        const hadMusic = this.musicHowl?.playing();
        const originalMusicVolume = this.musicVolume;

        if (hadMusic) {
            await this.fadeMusic(musicVolumeDuringVoice, fadeDuration);
        }

        // 2. 播放语音
        await this.playVoice(audioData);

        // 3. 恢复音乐音量
        if (hadMusic) {
            await this.fadeMusic(originalMusicVolume, fadeDuration);
        }
    }

    // ================== 全局控制 ==================

    /**
     * 设置主音量
     */
    setMasterVolume(volume: number): void {
        this.masterVolume = volume;
        Howler.volume(volume);
    }

    /**
     * 全部停止
     */
    stopAll(): void {
        this.stopMusic();
        this.stopVoice();
        if (this.fadeInterval) {
            clearInterval(this.fadeInterval);
            this.fadeInterval = null;
        }
        if (this.pendingFadeResolve) {
            const done = this.pendingFadeResolve;
            this.pendingFadeResolve = null;
            done();
        }
        // 注意：不要调用 Howler.unload()，这会卸载全局 AudioContext
        // 导致后续新创建的 Howl 实例无法播放
        // stopMusic() 和 stopVoice() 已经正确清理了各自的实例
    }

    /**
     * 全部暂停
     */
    pauseAll(): void {
        // 记录暂停时的播放状态
        this.wasMusicPlaying = this.musicHowl?.playing() || false;
        this.wasVoicePlaying = this.voiceHowl?.playing() || false;

        this.musicHowl?.pause();
        this.voiceHowl?.pause();
    }

    /**
     * 全部继续 - 只恢复暂停时正在播放的音轨
     */
    resumeAll(): void {
        if (this.wasMusicPlaying) {
            this.musicHowl?.play();
        }
        if (this.wasVoicePlaying) {
            this.voiceHowl?.play();
        }
        // 重置状态
        this.wasMusicPlaying = false;
        this.wasVoicePlaying = false;
    }

    /**
     * 获取完整状态
     */
    getState(): { music: AudioTrackState; voice: AudioTrackState } {
        return {
            music: {
                isPlaying: this.musicHowl?.playing() || false,
                volume: this.musicVolume,
                currentSource: null
            },
            voice: {
                isPlaying: this.voiceHowl?.playing() || false,
                volume: this.voiceVolume,
                currentSource: null
            }
        };
    }
}

// 单例导出
export const audioMixer = new AudioMixer();
