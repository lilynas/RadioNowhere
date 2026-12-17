"use client";

import { useState, useEffect, useCallback } from 'react';
import { getSettings, saveSettings, IApiSettings, ApiType, DEFAULT_SETTINGS } from '@shared/services/storage-service/settings';
import { getWebDavConfig, isWebDavConfigured, pushSettingsToWebDav } from '@shared/services/storage-service/webdav-sync';
import { testConnection, fetchModels, apiFetch } from '@shared/services/ai-service';
import { buildReadAloudUrl } from '@features/tts/lib/microsoft-tts';
import { buildOpenAiSpeechUrl, resolveOpenAiVoice } from '@features/tts/lib/openai-tts';
import { buildFishTtsUrl, resolveFishReferenceId } from '@features/tts/lib/fish-tts';
import { buildAzureBatchSsml, buildAzureTtsUrl, resolveAzureVoice } from '@features/tts/lib/azure-tts';
import { buildChirp3AuthHeaders, buildChirp3TtsUrl, decodeChirp3AudioResponse, resolveChirp3Voice } from '@features/tts/lib/chirp3-tts';
import { SettingsPanelState, SettingsPanelActions, SettingFieldValue, TestStatus, AutoSyncNotice } from '../types';

export function useSettingsPanel(isOpen: boolean): SettingsPanelState & SettingsPanelActions {
    const [settings, setSettings] = useState<IApiSettings>(DEFAULT_SETTINGS);
    const [testStatus, setTestStatus] = useState<TestStatus>("idle");
    const [testMessage, setTestMessage] = useState("");
    const [saved, setSaved] = useState(false);

    const [models, setModels] = useState<string[]>([]);
    const [loadingModels, setLoadingModels] = useState(false);
    const [showModelDropdown, setShowModelDropdown] = useState(false);

    const [ttsTestStatus, setTtsTestStatus] = useState<TestStatus>("idle");
    const [ttsTestMessage, setTtsTestMessage] = useState("");
    const [autoSyncNotice, setAutoSyncNotice] = useState<AutoSyncNotice>({ type: 'idle', message: '' });

    // Load settings on mount
    useEffect(() => {
        if (isOpen) {
            const stored = getSettings();
            setTimeout(() => {
                setSettings(stored);
                setTestStatus("idle");
                setTestMessage("");
                setSaved(false);
                setModels([]);
                setShowModelDropdown(false);
                setAutoSyncNotice({ type: 'idle', message: '' });
            }, 0);
        }
    }, [isOpen]);

    const handleFetchModels = useCallback(async () => {
        if (!settings.endpoint || !settings.apiKey) return;

        setLoadingModels(true);
        const modelList = await fetchModels(settings.endpoint, settings.apiKey, settings.apiType);
        setModels(modelList);
        setLoadingModels(false);

        if (modelList.length > 0) {
            setShowModelDropdown(true);
        }
    }, [settings.endpoint, settings.apiKey, settings.apiType]);

    const handleImportSettings = useCallback((nextSettings: IApiSettings) => {
        setSettings(nextSettings);
        saveSettings(nextSettings);
        setTestStatus("idle");
        setTestMessage("");
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
    }, []);

    const handleSave = useCallback(() => {
        saveSettings(settings);
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);

        const webdav = getWebDavConfig();
        if (webdav.autoSync && isWebDavConfigured(webdav)) {
            setAutoSyncNotice({ type: 'syncing', message: '正在自动同步到 WebDAV...' });
            void pushSettingsToWebDav(webdav, settings).then((result) => {
                setAutoSyncNotice({
                    type: result.success ? 'success' : 'error',
                    message: result.success ? '已保存并自动同步到 WebDAV' : `本地已保存，但自动同步失败：${result.message}`,
                    syncedAt: result.syncedAt,
                });
            });
        }
    }, [settings]);

    const handleTest = useCallback(async () => {
        setTestStatus("testing");
        setTestMessage("");

        saveSettings(settings);

        const result = await testConnection();
        setTestStatus(result.success ? "success" : "error");
        setTestMessage(result.message);

        if (result.success && models.length === 0) {
            handleFetchModels();
        }
    }, [settings, models.length, handleFetchModels]);

    const handleChange = useCallback((field: keyof IApiSettings, value: SettingFieldValue) => {
        setSaved(false);

        if (field === 'apiType') {
            const apiTypeValue = value as ApiType;

            setSettings(prev => {
                let defaultEndpoint = prev.endpoint;
                let defaultModel = prev.modelName;

                if (apiTypeValue === 'gemini') {
                    defaultEndpoint = 'https://generativelanguage.googleapis.com';
                    defaultModel = 'gemini-2.5-flash';
                } else if (apiTypeValue === 'vertexai') {
                    defaultEndpoint = '';
                    defaultModel = 'gemini-2.5-flash';
                } else if (apiTypeValue === 'openai') {
                    defaultEndpoint = '';
                    defaultModel = 'gpt-4o';
                }

                return {
                    ...prev,
                    apiType: apiTypeValue,
                    endpoint: defaultEndpoint,
                    modelName: defaultModel
                };
            });
        } else {
            setSettings(prev => ({ ...prev, [field]: value }));
        }
    }, []);

    const handleTtsTest = useCallback(async () => {
        setTtsTestStatus("testing");
        setTtsTestMessage("正在测试 TTS...");

        try {
            if (settings.ttsProvider === 'azure') {
                const apiKey = (settings.azureTtsApiKey || '').trim();
                if (!apiKey) {
                    setTtsTestStatus("error");
                    setTtsTestMessage("请先填写 Azure Speech API Key");
                    return;
                }

                const url = buildAzureTtsUrl(settings.azureTtsRegion, settings.azureTtsEndpoint);
                const host1Voice = resolveAzureVoice({
                    requestedVoice: 'Rasalgethi',
                    speaker: 'host1',
                    roleName: '阿哲',
                    defaultVoice: settings.azureTtsVoice,
                    voiceMap: settings.azureTtsVoiceMap,
                });
                const host2Voice = resolveAzureVoice({
                    requestedVoice: 'Laomedeia',
                    speaker: 'host2',
                    roleName: '小鱼',
                    defaultVoice: settings.azureTtsVoice,
                    voiceMap: settings.azureTtsVoiceMap,
                });
                const ssml = buildAzureBatchSsml({
                    lines: [
                        { voiceName: host1Voice, text: '测试开始，这里是阿哲。', pause: 120 },
                        { voiceName: host2Voice, text: '收到，这里是小鱼，多角色语音正常。' },
                    ],
                    rate: settings.azureTtsRate,
                    pitch: settings.azureTtsPitch,
                });

                const response = await apiFetch(url, {
                    method: 'POST',
                    headers: {
                        'Ocp-Apim-Subscription-Key': apiKey,
                        'Content-Type': 'application/ssml+xml',
                        'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3',
                        'User-Agent': 'RadioNowhere',
                    },
                    body: ssml,
                });

                if (response.ok) {
                    const buf = await response.arrayBuffer();
                    setTtsTestStatus("success");
                    setTtsTestMessage(`✅ Azure Speech 多角色 SSML 成功 (${host1Voice} + ${host2Voice}, ${(buf.byteLength / 1024).toFixed(1)} KB)`);
                } else {
                    const err = await response.text();
                    setTtsTestStatus("error");
                    setTtsTestMessage(`❌ ${response.status}: ${err.slice(0, 160)}`);
                }
            } else if (settings.ttsProvider === 'chirp3') {
                const apiKey = (settings.chirp3TtsApiKey || '').trim();
                if (!apiKey) {
                    setTtsTestStatus("error");
                    setTtsTestMessage("请先填写 Google Cloud API Key");
                    return;
                }

                const url = buildChirp3TtsUrl(settings.chirp3TtsEndpoint);
                const resolved = resolveChirp3Voice({
                    requestedVoice: settings.chirp3TtsVoice,
                    locale: settings.chirp3TtsLocale,
                    defaultVoice: settings.chirp3TtsVoice,
                    voiceMap: settings.chirp3TtsVoiceMap,
                });
                const speakingRate = Number.isFinite(settings.chirp3TtsSpeakingRate)
                    ? Math.max(0.25, Math.min(2.0, settings.chirp3TtsSpeakingRate))
                    : 1.0;

                const response = await apiFetch(url, {
                    method: 'POST',
                    headers: buildChirp3AuthHeaders(apiKey),
                    body: {
                        input: { text: '这是一段 Google Chirp 3 HD 语音测试。' },
                        voice: {
                            languageCode: resolved.languageCode,
                            name: resolved.name,
                        },
                        audioConfig: {
                            audioEncoding: 'MP3',
                            speakingRate,
                        },
                    },
                });

                if (response.ok) {
                    const buf = decodeChirp3AudioResponse(await response.json());
                    setTtsTestStatus("success");
                    setTtsTestMessage(`✅ Google Chirp 3 HD (${resolved.name}) 连接成功! (${(buf.byteLength / 1024).toFixed(1)} KB)`);
                } else {
                    const err = await response.text();
                    setTtsTestStatus("error");
                    setTtsTestMessage(`❌ ${response.status}: ${err.slice(0, 160)}`);
                }
            } else if (settings.ttsProvider === 'microsoft') {
                const url = buildReadAloudUrl({
                    endpoint: settings.msTtsEndpoint || 'https://ra.yfi.moe',
                    text: '这是一段语音测试。',
                    voiceName: settings.msTtsVoice || 'zh-CN-XiaoxiaoNeural',
                    token: settings.msTtsAuthKey,
                    rate: settings.msTtsRate,
                    pitch: settings.msTtsPitch,
                    volume: settings.msTtsVolume,
                });

                const response = await apiFetch(url, { method: 'GET', headers: {} });

                if (response.ok) {
                    const contentType = response.headers.get('content-type') || '';
                    const buf = await response.arrayBuffer();
                    if (contentType.includes('audio') || buf.byteLength > 100) {
                        setTtsTestStatus("success");
                        setTtsTestMessage(`✅ 微软 read-aloud TTS 连接成功! (${(buf.byteLength / 1024).toFixed(1)} KB)`);
                    } else {
                        setTtsTestStatus("error");
                        setTtsTestMessage(`❌ 返回类型异常: ${contentType}`);
                    }
                } else {
                    const err = await response.text();
                    setTtsTestStatus("error");
                    setTtsTestMessage(`❌ ${response.status}: ${err.slice(0, 120)}`);
                }
            } else if (settings.ttsProvider === 'openai') {
                const apiKey = (settings.openaiTtsApiKey || settings.apiKey || '').trim();
                if (!apiKey) {
                    setTtsTestStatus("error");
                    setTtsTestMessage("请先填写 OpenAI TTS API Key");
                    return;
                }

                const fallbackEndpoint = settings.apiType === 'openai' && settings.endpoint
                    ? settings.endpoint
                    : 'https://api.openai.com';
                const url = buildOpenAiSpeechUrl(settings.openaiTtsEndpoint || fallbackEndpoint);
                const model = (settings.openaiTtsModel || 'tts-1').trim();
                const voice = resolveOpenAiVoice(settings.openaiTtsVoice);

                const response = await apiFetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${apiKey}`,
                    },
                    body: {
                        model,
                        input: '这是一段语音测试。',
                        voice,
                        response_format: 'mp3',
                        speed: settings.openaiTtsSpeed || 1.0,
                    },
                });

                if (response.ok) {
                    const buf = await response.arrayBuffer();
                    setTtsTestStatus("success");
                    setTtsTestMessage(`✅ OpenAI TTS (${model}/${voice}) 连接成功! (${(buf.byteLength / 1024).toFixed(1)} KB)`);
                } else {
                    const err = await response.text();
                    setTtsTestStatus("error");
                    setTtsTestMessage(`❌ ${response.status}: ${err.slice(0, 150)}`);
                }
            } else if (settings.ttsProvider === 'fish') {
                const apiKey = (settings.fishTtsApiKey || '').trim();
                if (!apiKey) {
                    setTtsTestStatus("error");
                    setTtsTestMessage("请先填写 Fish Audio API Key");
                    return;
                }

                const url = buildFishTtsUrl(settings.fishTtsEndpoint);
                const model = (settings.fishTtsModel || 's2-pro').trim();
                const referenceId = resolveFishReferenceId(undefined, settings.fishTtsReferenceId);
                const body: Record<string, unknown> = {
                    text: '这是一段语音测试。',
                    format: 'mp3',
                    mp3_bitrate: 128,
                    latency: settings.fishTtsLatency === 'balanced' ? 'balanced' : 'normal',
                };
                if (referenceId) {
                    body.reference_id = referenceId;
                }

                const response = await apiFetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${apiKey}`,
                        'model': model,
                    },
                    body,
                });

                if (response.ok) {
                    const buf = await response.arrayBuffer();
                    setTtsTestStatus("success");
                    setTtsTestMessage(`✅ Fish Audio (${model}) 连接成功! (${(buf.byteLength / 1024).toFixed(1)} KB)`);
                } else {
                    const err = await response.text();
                    setTtsTestStatus("error");
                    setTtsTestMessage(`❌ ${response.status}: ${err.slice(0, 150)}`);
                }
            } else {
                const ttsKey = settings.ttsApiKey || settings.apiKey;
                if (!ttsKey) {
                    setTtsTestStatus("error");
                    setTtsTestMessage("请先填写 API Key");
                    return;
                }

                let apiUrl = '';
                const method = 'POST';
                const headers: Record<string, string> = { 'Content-Type': 'application/json' };

                if (settings.apiType === 'vertexai' && settings.ttsUseVertex) {
                    const model = settings.ttsModel || 'gemini-2.5-flash';
                    const isGcpApiKey = settings.apiKey.startsWith('AIza');
                    apiUrl = `https://${settings.gcpLocation}-aiplatform.googleapis.com/v1/projects/${settings.gcpProject}/locations/${settings.gcpLocation}/publishers/google/models/${model}:generateContent` + (isGcpApiKey ? `?key=${settings.apiKey}` : '');

                    if (!isGcpApiKey) {
                        headers['Authorization'] = `Bearer ${settings.apiKey}`;
                    }
                } else {
                    const baseUrl = settings.ttsEndpoint || 'https://generativelanguage.googleapis.com';
                    const ttsModel = settings.ttsModel || 'gemini-2.5-flash-preview-tts';
                    apiUrl = `${baseUrl}/v1beta/models/${ttsModel}:generateContent`;
                    headers['x-goog-api-key'] = ttsKey;
                }

                const response = await fetch('/api/proxy', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        url: apiUrl,
                        method,
                        headers,
                        body: {
                            contents: [{ role: "user", parts: [{ text: 'Say the following text: 这是一个测试。' }] }],
                            generationConfig: {
                                responseModalities: ['AUDIO'],
                                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } }
                            }
                        }
                    })
                });

                if (response.ok) {
                    setTtsTestStatus("success");
                    setTtsTestMessage("✅ Gemini TTS 连接成功!");
                } else {
                    const err = await response.text();
                    setTtsTestStatus("error");
                    setTtsTestMessage(`❌ ${response.status}: ${err.slice(0, 200)}`);
                }
            }
        } catch (e) {
            setTtsTestStatus("error");
            setTtsTestMessage(`❌ 连接失败: ${e}`);
        }
    }, [settings]);

    const handleSelectModel = useCallback((model: string) => {
        handleChange("modelName", model);
        setShowModelDropdown(false);
    }, [handleChange]);

    return {
        // State
        settings,
        testStatus,
        testMessage,
        saved,
        models,
        loadingModels,
        showModelDropdown,
        ttsTestStatus,
        ttsTestMessage,
        autoSyncNotice,
        // Actions
        handleChange,
        handleImportSettings,
        handleSave,
        handleTest,
        handleFetchModels,
        handleTtsTest,
        handleSelectModel,
        setShowModelDropdown,
    };
}
