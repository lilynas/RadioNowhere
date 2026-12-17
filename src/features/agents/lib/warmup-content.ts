/**
 * Warmup Content - 预热内容模块
 * 处理开场问候语和过渡音乐
 */

import { ttsAgent } from '@features/tts/lib/tts-agent';
import { resolveAzureVoice } from '@features/tts/lib/azure-tts';
import { resolveChirp3Voice } from '@features/tts/lib/chirp3-tts';
import { getSettings } from '@shared/services/storage-service/settings';
import { audioMixer } from '@shared/services/audio-service/mixer';
import { radioMonitor } from '@shared/services/monitor-service';
import { StationConfig, StationShift } from '@features/stations/lib/station-types';
import { getActiveStation } from '@features/stations/lib/station-store';
import { getCurrentShift } from '@features/stations/lib/station-registry';

// 按电台+档期缓存开场问候语音频，避免切台重复消耗 TTS
const greetingAudioCache = new Map<string, ArrayBuffer>();

/**
 * 获取电台专属快速问候语（不调用 AI，直接生成）
 */
export function getQuickGreeting(station?: StationConfig, shift?: StationShift): string {
    const activeStation = station ?? getActiveStation();
    const activeShift = shift ?? getCurrentShift(activeStation);

    const host = activeShift.residentPool[0]?.roleName;
    const intros = {
        jazz: '唱针先落下去。你听，最先抓住你的是哪件乐器？',
        blues: '手边要是有张桌子，借个边儿。等会儿咱俩敲个拍子。',
        pop: '咱们赌一把。这首前奏响起来，你能忍几秒才跟着哼？',
        nowhere: '先别摘耳机。今天捡到一个声音，想给你听听。',
        talk: '小鱼刚让我先别说话。行，我忍一会儿，等她把这事儿捋顺。',
        news: '我们正在核对刚刚收到的几条消息，稍后为您播报。',
    };
    return `${activeStation.frequency}，${activeStation.name}。我是${host}。${intros[activeStation.id]}`;
}

/**
 * 播放电台预热内容（按台缓存问候语 + 背景音乐切入）
 */
export async function playWarmupContent(
    station: StationConfig,
    active: () => boolean
): Promise<void> {
    const activeStation = station;
    const activeShift = getCurrentShift(activeStation);
    console.log(`[Director] Starting warmup content for [${activeStation.id}]...`);
    radioMonitor.updateStatus('DIRECTOR', 'BUSY', `[${activeStation.frequency}] Playing warmup...`);

    try {
        // 优先命中本台+本班次+当前 TTS 渠道/音色的缓存问候语，切换渠道或改音色后立即生效
        const settings = getSettings();
        const resident = activeShift.residentPool[0];
        const residentVoice = resident?.voiceName;
        const providerVoiceKey = settings.ttsProvider === 'azure'
            ? resolveAzureVoice({
                requestedVoice: residentVoice,
                speaker: 'host1',
                roleName: resident?.roleName,
                defaultVoice: settings.azureTtsVoice,
                voiceMap: settings.azureTtsVoiceMap,
            })
            : settings.ttsProvider === 'chirp3'
                ? resolveChirp3Voice({
                    requestedVoice: residentVoice,
                    speaker: 'host1',
                    roleName: resident?.roleName,
                    locale: settings.chirp3TtsLocale,
                    defaultVoice: settings.chirp3TtsVoice,
                    voiceMap: settings.chirp3TtsVoiceMap,
                }).name
                : (residentVoice || 'default');
        const cacheKey = `${activeStation.id}:${activeShift.id}:${settings.ttsProvider}:${providerVoiceKey}`;
        let audioData = greetingAudioCache.get(cacheKey);

        if (!audioData) {
            const greeting = getQuickGreeting(activeStation, activeShift);
            const ttsResult = await ttsAgent.generateSpeech(
                greeting,
                'host1',
                {
                    mood: activeStation.id === 'news' ? 'serious' : 'warm',
                    priority: 10,
                    voiceName: residentVoice,
                    roleName: resident?.roleName,
                    customStyle: resident?.personality,
                }
            );
            if (ttsResult.success && ttsResult.audioData) {
                audioData = ttsResult.audioData;
                greetingAudioCache.set(cacheKey, audioData);
            }
        }

        // 播放问候语（叠加在音乐上）
        if (audioData && active()) {
            if (activeStation.category === 'music') {
                await audioMixer.fadeMusic(0.15, 500);
            }
            if (!active()) return;
            await audioMixer.playVoice(audioData);
            if (!active()) return;
            if (activeStation.category === 'music') {
                await audioMixer.fadeMusic(0.7, 1000);
            }
        }

        radioMonitor.log('DIRECTOR', 'Warmup content playing', 'info');
    } catch (error) {
        console.warn('[Director] Warmup playback error:', error);
    }
}
