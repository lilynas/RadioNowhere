import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TalkBlock } from '@shared/types/radio-core';
import * as SettingsModule from '@shared/services/storage-service/settings';
import { ttsAgent } from '@features/tts/lib/tts-agent';
import { setActiveStationId } from '@features/stations/lib/station-store';
import { createDefaultState } from '../director-types';
import { prepareTalkBlock } from '../talk-executor';

function createTalkState(block: TalkBlock) {
    const state = createDefaultState();
    state.isRunning = true;
    state.context = {
        timeline: {
            id: 'ep-talk',
            blocks: [block],
            estimatedDuration: 30,
            metadata: {
                stationId: 'talk',
                cast: {
                    showType: 'talk',
                    showName: '脱口秀',
                    members: [
                        { roleId: 'host1', roleName: '阿哲', voiceName: 'Rasalgethi', personality: '主咖' },
                        { roleId: 'host2', roleName: '小鱼', voiceName: 'Laomedeia', personality: '搭档' },
                        { roleId: 'guest', roleName: '热线听众', voiceName: 'Iapetus', personality: '来电' },
                    ],
                },
            },
        },
        currentBlockIndex: 0,
        isPaused: false,
    };
    return state;
}

describe('TalkExecutor multi-role TTS routing', () => {
    beforeEach(() => {
        setActiveStationId('talk');
        vi.spyOn(ttsAgent, 'generateBatchedSpeech').mockResolvedValue({
            id: 'batch-1',
            success: true,
            audioData: new ArrayBuffer(256),
        });
        vi.spyOn(ttsAgent, 'generateSpeech').mockResolvedValue({
            id: 'single-1',
            success: true,
            audioData: new ArrayBuffer(128),
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('uses single multi-voice SSML batch for Azure when no call-in telephone filter is active', async () => {
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'azure',
            azureTtsApiKey: 'azure-key',
        });

        const block: TalkBlock = {
            type: 'talk',
            id: 'talk-1',
            scripts: [
                { speaker: 'host1', voiceName: 'Rasalgethi', text: '那把伞我真是借的。' },
                { speaker: 'host2', voiceName: 'Laomedeia', text: '跟谁借的？' },
            ],
        };
        const state = createTalkState(block);
        await prepareTalkBlock(state, block);

        expect(ttsAgent.generateBatchedSpeech).toHaveBeenCalledTimes(1);
        expect(ttsAgent.generateSpeech).not.toHaveBeenCalled();
        expect(state.preparedAudio.has('talk-1-batch')).toBe(true);
    });

    it('splits Azure block per line when FM 104.5 caller needs telephone filter', async () => {
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'azure',
            azureTtsApiKey: 'azure-key',
        });

        const block: TalkBlock = {
            type: 'talk',
            id: 'talk-2',
            scripts: [
                { speaker: 'host1', voiceName: 'Rasalgethi', text: '喂，接通一位热线听众。' },
                { speaker: 'guest', voiceName: 'Iapetus', text: '我昨晚在地铁口也撞见了。' },
            ],
        };
        const state = createTalkState(block);
        await prepareTalkBlock(state, block);

        expect(ttsAgent.generateBatchedSpeech).not.toHaveBeenCalled();
        expect(ttsAgent.generateSpeech).toHaveBeenCalledTimes(2);
        expect(ttsAgent.generateSpeech).toHaveBeenNthCalledWith(
            2,
            '我昨晚在地铁口也撞见了。',
            'guest',
            expect.objectContaining({ voiceName: 'Iapetus', roleName: '热线听众' })
        );
    });

    it('synthesizes each line independently with role metadata under Google Chirp 3 HD', async () => {
        vi.spyOn(SettingsModule, 'getSettings').mockReturnValue({
            ...SettingsModule.DEFAULT_SETTINGS,
            ttsProvider: 'chirp3',
            chirp3TtsApiKey: 'AIza-key',
        });

        const block: TalkBlock = {
            type: 'talk',
            id: 'talk-3',
            scripts: [
                { speaker: 'host1', voiceName: 'Rasalgethi', text: '先别急。' },
                { speaker: 'host2', voiceName: 'Laomedeia', text: '你先说清楚。' },
                { speaker: 'guest', voiceName: 'Iapetus', text: '听我补充一句。' },
            ],
        };
        const state = createTalkState(block);
        await prepareTalkBlock(state, block);

        expect(ttsAgent.generateBatchedSpeech).not.toHaveBeenCalled();
        expect(ttsAgent.generateSpeech).toHaveBeenCalledTimes(3);
        expect(ttsAgent.generateSpeech).toHaveBeenNthCalledWith(
            1,
            '先别急。',
            'host1',
            expect.objectContaining({ voiceName: 'Rasalgethi', roleName: '阿哲' })
        );
        expect(ttsAgent.generateSpeech).toHaveBeenNthCalledWith(
            2,
            '你先说清楚。',
            'host2',
            expect.objectContaining({ voiceName: 'Laomedeia', roleName: '小鱼' })
        );
        expect(ttsAgent.generateSpeech).toHaveBeenNthCalledWith(
            3,
            '听我补充一句。',
            'guest',
            expect.objectContaining({ voiceName: 'Iapetus', roleName: '热线听众' })
        );
    });
});
