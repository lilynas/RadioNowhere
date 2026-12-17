"use client";

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Zap, Loader2, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { IApiSettings, RoleVoiceMap, TTSProvider } from '@shared/services/storage-service/settings';
import { OPENAI_TTS_VOICES } from '@features/tts/lib/openai-tts';
import { FISH_TTS_MODELS } from '@features/tts/lib/fish-tts';
import { AZURE_REGIONS, AZURE_ZH_VOICES } from '@features/tts/lib/azure-tts';
import { CHIRP3_LOCALES, CHIRP3_VOICES } from '@features/tts/lib/chirp3-tts';
import { RESIDENT_ROLE_SLOTS } from '@features/tts/lib/role-voice-map';
import { SettingFieldValue, TestStatus } from '../types';

interface TTSSettingsProps {
    settings: IApiSettings;
    ttsTestStatus: TestStatus;
    ttsTestMessage: string;
    onSettingChange: (field: keyof IApiSettings, value: SettingFieldValue) => void;
    onTtsTest: () => Promise<void>;
}

const PROVIDER_ORDER: TTSProvider[] = ["gemini", "azure", "chirp3", "microsoft", "openai", "fish"];

const PROVIDER_LABELS: Record<TTSProvider, string> = {
    gemini: "Gemini TTS",
    azure: "Azure F0",
    chirp3: "Chirp 3 HD",
    microsoft: "微软 TTS",
    openai: "OpenAI TTS",
    fish: "Fish Audio",
};

const PROVIDER_DESC: Record<TTSProvider, string> = {
    gemini: "Google Gemini 原生 TTS，支持情感表达和双人批量合成",
    azure: "Azure Speech REST API (F0 免费层每月 50 万字符 / 20 次每分)，支持单次多角色 SSML 批量合成与独立角色映射",
    chirp3: "Google Cloud Text-to-Speech Chirp 3 HD，支持 30 种高清多语种音色与独立角色映射",
    microsoft: "兼容 yy4382/read-aloud (/api/synthesis)，支持自定义转发器与 Token",
    openai: "标准 OpenAI /v1/audio/speech 接口，兼容官方及第三方中转",
    fish: "Fish Audio 原生 /v1/tts 接口，支持 S3 Pro / S2 Pro 及自定义音色 reference_id",
};

export default function TTSSettings({
    settings,
    ttsTestStatus,
    ttsTestMessage,
    onSettingChange,
    onTtsTest,
}: TTSSettingsProps) {
    const [showAzureRoleMap, setShowAzureRoleMap] = useState(false);
    const [showChirp3RoleMap, setShowChirp3RoleMap] = useState(false);

    const isGeminiTts = settings.ttsProvider === 'gemini';
    const isAzureTts = settings.ttsProvider === 'azure';
    const isChirp3Tts = settings.ttsProvider === 'chirp3';
    const isOpenAiTts = settings.ttsProvider === 'openai';
    const isFishTts = settings.ttsProvider === 'fish';
    const useVertex = isGeminiTts && settings.ttsUseVertex && settings.apiType === 'vertexai';
    const hasDirectKey = Boolean(settings.ttsApiKey || settings.apiKey);
    const hasVertexConfig = Boolean(settings.apiKey && settings.gcpProject && settings.gcpLocation);
    const hasAzureKey = Boolean(settings.azureTtsApiKey?.trim());
    const hasChirp3Key = Boolean(settings.chirp3TtsApiKey?.trim());
    const hasOpenAiKey = Boolean(settings.openaiTtsApiKey || settings.apiKey);
    const hasFishKey = Boolean(settings.fishTtsApiKey?.trim());

    const isTtsTestDisabled =
        ttsTestStatus === "testing" ||
        (isGeminiTts && (useVertex ? !hasVertexConfig : !hasDirectKey)) ||
        (isAzureTts && !hasAzureKey) ||
        (isChirp3Tts && !hasChirp3Key) ||
        (isOpenAiTts && !hasOpenAiKey) ||
        (isFishTts && !hasFishKey);

    const handleRoleMapChange = (
        field: 'azureTtsVoiceMap' | 'chirp3TtsVoiceMap',
        slotKey: string,
        voiceValue: string
    ) => {
        const next: RoleVoiceMap = { ...(settings[field] || {}) };
        const trimmed = voiceValue.trim();
        if (trimmed) {
            next[slotKey] = trimmed;
        } else {
            delete next[slotKey];
        }
        onSettingChange(field, next);
    };

    const azureCustomCount = Object.keys(settings.azureTtsVoiceMap || {}).length;
    const chirp3CustomCount = Object.keys(settings.chirp3TtsVoiceMap || {}).length;

    return (
        <div className="border-t border-neutral-800 pt-4">
            <h3 className="text-sm font-semibold text-neutral-300 mb-3">🎤 TTS Settings</h3>

            {/* TTS Provider Selector */}
            <div className="space-y-2 mb-4">
                <label className="text-sm font-medium text-neutral-400">TTS 渠道</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {PROVIDER_ORDER.map((provider) => (
                        <button
                            key={provider}
                            onClick={() => onSettingChange("ttsProvider", provider)}
                            className={`px-3 py-2.5 rounded-xl font-medium text-xs sm:text-sm transition-all ${settings.ttsProvider === provider
                                    ? "bg-purple-600 text-white"
                                    : "bg-neutral-800 text-neutral-400 hover:bg-neutral-700"
                                }`}
                        >
                            {PROVIDER_LABELS[provider]}
                        </button>
                    ))}
                </div>
                <p className="text-xs text-neutral-500">
                    {PROVIDER_DESC[settings.ttsProvider]}
                </p>
            </div>

            {/* Gemini TTS Settings */}
            {settings.ttsProvider === "gemini" && (
                <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="space-y-4"
                >
                    {settings.apiType === 'vertexai' && (
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={settings.ttsUseVertex}
                                onChange={(e) => onSettingChange("ttsUseVertex", e.target.checked)}
                                className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 bg-neutral-800 border-neutral-700"
                            />
                            <span className="text-xs text-neutral-400">共用 Vertex 配置</span>
                        </label>
                    )}

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">TTS Endpoint</label>
                        <input
                            type="text"
                            value={settings.ttsEndpoint}
                            onChange={(e) => onSettingChange("ttsEndpoint", e.target.value)}
                            placeholder="留空使用官方 (https://generativelanguage.googleapis.com)"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">TTS API Key</label>
                        <input
                            type="password"
                            value={settings.ttsApiKey}
                            onChange={(e) => onSettingChange("ttsApiKey", e.target.value)}
                            placeholder="AIzaSy... (Gemini官方密钥)"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                        <p className="text-xs text-neutral-500">留空则使用主 API Key</p>
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">TTS Model</label>
                        <select
                            value={settings.ttsModel}
                            onChange={(e) => onSettingChange("ttsModel", e.target.value)}
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white focus:outline-none focus:border-purple-500 transition-colors"
                        >
                            <option value="gemini-2.5-flash-preview-tts">Flash TTS (快速推荐)</option>
                            <option value="gemini-2.5-pro-preview-tts">Pro TTS (高质量)</option>
                        </select>
                        <p className="text-xs text-neutral-500">AI 会根据角色自动选择合适的音色</p>
                    </div>
                </motion.div>
            )}

            {/* Azure Speech (F0 / Standard) Settings */}
            {settings.ttsProvider === "azure" && (
                <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="space-y-4"
                >
                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">Azure Region</label>
                            <input
                                type="text"
                                list="azure-tts-regions"
                                value={settings.azureTtsRegion}
                                onChange={(e) => onSettingChange("azureTtsRegion", e.target.value)}
                                placeholder="eastus"
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-sm placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                            />
                            <datalist id="azure-tts-regions">
                                {AZURE_REGIONS.map((r) => (
                                    <option key={r.id} value={r.id}>{r.label}</option>
                                ))}
                            </datalist>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">默认兜底音色</label>
                            <input
                                type="text"
                                list="azure-tts-voices"
                                value={settings.azureTtsVoice}
                                onChange={(e) => onSettingChange("azureTtsVoice", e.target.value)}
                                placeholder="zh-CN-XiaoxiaoNeural"
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors font-mono"
                            />
                        </div>
                    </div>

                    <datalist id="azure-tts-voices">
                        {AZURE_ZH_VOICES.map((v) => (
                            <option key={v.id} value={v.id}>{v.name} · {v.style}</option>
                        ))}
                    </datalist>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">Azure Speech Key</label>
                        <input
                            type="password"
                            value={settings.azureTtsApiKey}
                            onChange={(e) => onSettingChange("azureTtsApiKey", e.target.value)}
                            placeholder="Azure 门户语音资源的 KEY 1 或 KEY 2"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">自定义 Endpoint (可选)</label>
                        <input
                            type="text"
                            value={settings.azureTtsEndpoint}
                            onChange={(e) => onSettingChange("azureTtsEndpoint", e.target.value)}
                            placeholder="留空自动使用 https://<region>.tts.speech.microsoft.com/cognitiveservices/v1"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="text-xs font-medium text-neutral-400">语速 (Rate)</label>
                                <span className="text-xs font-mono text-purple-400">
                                    {settings.azureTtsRate > 0 ? `+${settings.azureTtsRate}%` : `${settings.azureTtsRate}%`}
                                </span>
                            </div>
                            <input
                                type="range"
                                min={-30}
                                max={30}
                                step={5}
                                value={settings.azureTtsRate}
                                onChange={(e) => onSettingChange("azureTtsRate", parseInt(e.target.value, 10))}
                                className="w-full accent-purple-500"
                            />
                        </div>

                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="text-xs font-medium text-neutral-400">音调 (Pitch)</label>
                                <span className="text-xs font-mono text-purple-400">
                                    {settings.azureTtsPitch > 0 ? `+${settings.azureTtsPitch}%` : `${settings.azureTtsPitch}%`}
                                </span>
                            </div>
                            <input
                                type="range"
                                min={-15}
                                max={15}
                                step={1}
                                value={settings.azureTtsPitch}
                                onChange={(e) => onSettingChange("azureTtsPitch", parseInt(e.target.value, 10))}
                                className="w-full accent-purple-500"
                            />
                        </div>
                    </div>

                    {/* Azure 独立多角色音色映射 */}
                    <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 overflow-hidden">
                        <button
                            type="button"
                            onClick={() => setShowAzureRoleMap(prev => !prev)}
                            className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-neutral-800/50 transition-colors"
                        >
                            <div>
                                <div className="text-xs font-medium text-neutral-200">
                                    独立多角色音色映射 {azureCustomCount > 0 ? `(已自定义 ${azureCustomCount} 项)` : "(默认 12 角色独立声线)"}
                                </div>
                                <div className="text-[11px] text-neutral-500">
                                    所有常驻主机与热线默认各有独立声线，可按角色单独覆盖（支持 Neural / DragonHD）
                                </div>
                            </div>
                            {showAzureRoleMap ? <ChevronUp size={16} className="text-neutral-400 shrink-0" /> : <ChevronDown size={16} className="text-neutral-400 shrink-0" />}
                        </button>

                        {showAzureRoleMap && (
                            <div className="px-3.5 pb-3.5 pt-2 border-t border-neutral-800 space-y-2.5">
                                <div className="flex justify-end">
                                    <button
                                        type="button"
                                        onClick={() => onSettingChange("azureTtsVoiceMap", {})}
                                        disabled={azureCustomCount === 0}
                                        className="inline-flex items-center gap-1 text-[11px] text-neutral-400 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <RotateCcw size={12} />
                                        恢复默认映射
                                    </button>
                                </div>
                                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                                    {RESIDENT_ROLE_SLOTS.map((slot) => (
                                        <div key={slot.key} className="grid grid-cols-[1fr_1.35fr] items-center gap-2">
                                            <div className="min-w-0">
                                                <div className="text-xs text-neutral-200 truncate">{slot.roleName}</div>
                                                <div className="text-[10px] text-neutral-500 truncate">{slot.stationLabel}</div>
                                            </div>
                                            <input
                                                type="text"
                                                list="azure-tts-voices"
                                                value={settings.azureTtsVoiceMap?.[slot.key] ?? ""}
                                                onChange={(e) => handleRoleMapChange("azureTtsVoiceMap", slot.key, e.target.value)}
                                                placeholder={slot.defaultAzureVoice}
                                                className="w-full px-2.5 py-1.5 bg-neutral-800 border border-neutral-700 rounded-lg text-white text-[11px] font-mono placeholder-neutral-500 focus:outline-none focus:border-purple-500"
                                            />
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </motion.div>
            )}

            {/* Google Cloud Chirp 3 HD Settings */}
            {settings.ttsProvider === "chirp3" && (
                <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="space-y-4"
                >
                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">Google Cloud API Key / OAuth Token</label>
                        <input
                            type="password"
                            value={settings.chirp3TtsApiKey}
                            onChange={(e) => onSettingChange("chirp3TtsApiKey", e.target.value)}
                            placeholder="AIzaSy... (已启用 Cloud Text-to-Speech API) 或 ya29... Token"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                        <p className="text-xs text-neutral-500">
                            需在 GCP 控制台启用 Cloud Text-to-Speech API；支持 API Key 或 Bearer Access Token
                        </p>
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">API Endpoint (可选)</label>
                        <input
                            type="text"
                            value={settings.chirp3TtsEndpoint}
                            onChange={(e) => onSettingChange("chirp3TtsEndpoint", e.target.value)}
                            placeholder="https://texttospeech.googleapis.com"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-xs placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                        <p className="text-xs text-neutral-500">自动拼接 /v1/text:synthesize，支持自建反代地址</p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">语言区域 (Locale)</label>
                            <select
                                value={settings.chirp3TtsLocale}
                                onChange={(e) => onSettingChange("chirp3TtsLocale", e.target.value)}
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-xs focus:outline-none focus:border-purple-500 transition-colors"
                            >
                                {CHIRP3_LOCALES.map((loc) => (
                                    <option key={loc.id} value={loc.id}>{loc.label}</option>
                                ))}
                            </select>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">默认兜底音色</label>
                            <select
                                value={settings.chirp3TtsVoice}
                                onChange={(e) => onSettingChange("chirp3TtsVoice", e.target.value)}
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-xs focus:outline-none focus:border-purple-500 transition-colors"
                            >
                                {CHIRP3_VOICES.map((v) => (
                                    <option key={v.id} value={v.id}>
                                        {v.id} ({v.gender === 'female' ? '女' : '男'} · {v.style})
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="text-sm font-medium text-neutral-400">语速 (Speaking Rate)</label>
                            <span className="text-xs font-mono text-purple-400">{settings.chirp3TtsSpeakingRate.toFixed(2)}x</span>
                        </div>
                        <input
                            type="range"
                            min={0.5}
                            max={2.0}
                            step={0.05}
                            value={settings.chirp3TtsSpeakingRate}
                            onChange={(e) => onSettingChange("chirp3TtsSpeakingRate", parseFloat(e.target.value))}
                            className="w-full accent-purple-500"
                        />
                    </div>

                    {/* Chirp 3 HD 独立多角色音色映射 */}
                    <div className="rounded-xl border border-neutral-800 bg-neutral-950/60 overflow-hidden">
                        <button
                            type="button"
                            onClick={() => setShowChirp3RoleMap(prev => !prev)}
                            className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-neutral-800/50 transition-colors"
                        >
                            <div>
                                <div className="text-xs font-medium text-neutral-200">
                                    独立多角色音色映射 {chirp3CustomCount > 0 ? `(已自定义 ${chirp3CustomCount} 项)` : "(默认 12 角色独立星名声线)"}
                                </div>
                                <div className="text-[11px] text-neutral-500">
                                    自动拼接 {settings.chirp3TtsLocale || "cmn-CN"}-Chirp3-HD-*，可按角色单独指定不同星名
                                </div>
                            </div>
                            {showChirp3RoleMap ? <ChevronUp size={16} className="text-neutral-400 shrink-0" /> : <ChevronDown size={16} className="text-neutral-400 shrink-0" />}
                        </button>

                        {showChirp3RoleMap && (
                            <div className="px-3.5 pb-3.5 pt-2 border-t border-neutral-800 space-y-2.5">
                                <div className="flex justify-end">
                                    <button
                                        type="button"
                                        onClick={() => onSettingChange("chirp3TtsVoiceMap", {})}
                                        disabled={chirp3CustomCount === 0}
                                        className="inline-flex items-center gap-1 text-[11px] text-neutral-400 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <RotateCcw size={12} />
                                        恢复默认映射
                                    </button>
                                </div>
                                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                                    {RESIDENT_ROLE_SLOTS.map((slot) => (
                                        <div key={slot.key} className="grid grid-cols-[1fr_1.35fr] items-center gap-2">
                                            <div className="min-w-0">
                                                <div className="text-xs text-neutral-200 truncate">{slot.roleName}</div>
                                                <div className="text-[10px] text-neutral-500 truncate">{slot.stationLabel}</div>
                                            </div>
                                            <select
                                                value={settings.chirp3TtsVoiceMap?.[slot.key] ?? ""}
                                                onChange={(e) => handleRoleMapChange("chirp3TtsVoiceMap", slot.key, e.target.value)}
                                                className="w-full px-2.5 py-1.5 bg-neutral-800 border border-neutral-700 rounded-lg text-white text-[11px] focus:outline-none focus:border-purple-500"
                                            >
                                                <option value="">默认 ({slot.defaultChirp3Voice})</option>
                                                {CHIRP3_VOICES.map((v) => (
                                                    <option key={v.id} value={v.id}>
                                                        {v.id} ({v.gender === 'female' ? '女' : '男'} · {v.style})
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </motion.div>
            )}

            {/* Microsoft TTS (yy4382/read-aloud) Settings */}
            {settings.ttsProvider === "microsoft" && (
                <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="space-y-4"
                >
                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">Read-Aloud Endpoint</label>
                        <input
                            type="text"
                            value={settings.msTtsEndpoint}
                            onChange={(e) => onSettingChange("msTtsEndpoint", e.target.value)}
                            placeholder="https://ra.yfi.moe"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                        <p className="text-xs text-neutral-500">
                            填写自建或公共 yy4382/read-aloud 地址（自动调用 /api/synthesis）
                        </p>
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">Token (可选)</label>
                        <input
                            type="password"
                            value={settings.msTtsAuthKey}
                            onChange={(e) => onSettingChange("msTtsAuthKey", e.target.value)}
                            placeholder="若服务端设置了 TOKEN 环境变量请填写"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">默认音色 (voiceName)</label>
                        <input
                            type="text"
                            value={settings.msTtsVoice}
                            onChange={(e) => onSettingChange("msTtsVoice", e.target.value)}
                            placeholder="zh-CN-XiaoxiaoNeural"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                    </div>
                </motion.div>
            )}

            {/* OpenAI TTS Settings */}
            {settings.ttsProvider === "openai" && (
                <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="space-y-4"
                >
                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">OpenAI TTS Endpoint</label>
                        <input
                            type="text"
                            value={settings.openaiTtsEndpoint}
                            onChange={(e) => onSettingChange("openaiTtsEndpoint", e.target.value)}
                            placeholder="留空沿用主 OpenAI Endpoint 或 https://api.openai.com"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                        <p className="text-xs text-neutral-500">自动拼接 /v1/audio/speech</p>
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">OpenAI TTS API Key</label>
                        <input
                            type="password"
                            value={settings.openaiTtsApiKey}
                            onChange={(e) => onSettingChange("openaiTtsApiKey", e.target.value)}
                            placeholder="sk-... (留空沿用主 API Key)"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">Model</label>
                            <input
                                type="text"
                                list="openai-tts-models"
                                value={settings.openaiTtsModel}
                                onChange={(e) => onSettingChange("openaiTtsModel", e.target.value)}
                                placeholder="tts-1"
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-sm placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                            />
                            <datalist id="openai-tts-models">
                                <option value="tts-1" />
                                <option value="tts-1-hd" />
                                <option value="gpt-4o-mini-tts" />
                            </datalist>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">默认音色</label>
                            <select
                                value={settings.openaiTtsVoice}
                                onChange={(e) => onSettingChange("openaiTtsVoice", e.target.value)}
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-sm focus:outline-none focus:border-purple-500 transition-colors"
                            >
                                {OPENAI_TTS_VOICES.map((v) => (
                                    <option key={v.id} value={v.id}>
                                        {v.name} ({v.style})
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="text-sm font-medium text-neutral-400">语速 (Speed)</label>
                            <span className="text-xs font-mono text-purple-400">{settings.openaiTtsSpeed.toFixed(2)}x</span>
                        </div>
                        <input
                            type="range"
                            min={0.5}
                            max={2.0}
                            step={0.05}
                            value={settings.openaiTtsSpeed}
                            onChange={(e) => onSettingChange("openaiTtsSpeed", parseFloat(e.target.value))}
                            className="w-full accent-purple-500"
                        />
                    </div>
                </motion.div>
            )}

            {/* Fish Audio Native TTS Settings */}
            {settings.ttsProvider === "fish" && (
                <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="space-y-4"
                >
                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">Fish Audio Endpoint</label>
                        <input
                            type="text"
                            value={settings.fishTtsEndpoint}
                            onChange={(e) => onSettingChange("fishTtsEndpoint", e.target.value)}
                            placeholder="https://api.fish.audio"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                        <p className="text-xs text-neutral-500">自动拼接 /v1/tts，支持自建反代地址</p>
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">Fish Audio API Key</label>
                        <input
                            type="password"
                            value={settings.fishTtsApiKey}
                            onChange={(e) => onSettingChange("fishTtsApiKey", e.target.value)}
                            placeholder="Fish Audio 控制台获取的 API Key"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">Model (Header)</label>
                            <input
                                type="text"
                                list="fish-tts-models"
                                value={settings.fishTtsModel}
                                onChange={(e) => onSettingChange("fishTtsModel", e.target.value)}
                                placeholder="s2-pro"
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-sm placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors"
                            />
                            <datalist id="fish-tts-models">
                                {FISH_TTS_MODELS.map((m) => (
                                    <option key={m.id} value={m.id}>{m.label}</option>
                                ))}
                            </datalist>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-medium text-neutral-400">延迟模式</label>
                            <select
                                value={settings.fishTtsLatency}
                                onChange={(e) => onSettingChange("fishTtsLatency", e.target.value)}
                                className="w-full px-3 py-2.5 bg-neutral-800 border border-neutral-700 rounded-xl text-white text-sm focus:outline-none focus:border-purple-500 transition-colors"
                            >
                                <option value="normal">Normal (标准音质)</option>
                                <option value="balanced">Balanced (低延迟)</option>
                            </select>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <label className="text-sm font-medium text-neutral-400">Reference ID / 音色模型 ID (可选)</label>
                        <input
                            type="text"
                            value={settings.fishTtsReferenceId}
                            onChange={(e) => onSettingChange("fishTtsReferenceId", e.target.value)}
                            placeholder="留空使用默认音色，或在 Fish Audio 声音库复制 Model ID"
                            className="w-full px-4 py-3 bg-neutral-800 border border-neutral-700 rounded-xl text-white placeholder-neutral-500 focus:outline-none focus:border-purple-500 transition-colors font-mono text-xs"
                        />
                    </div>
                </motion.div>
            )}

            {/* TTS Test Button */}
            <button
                onClick={onTtsTest}
                disabled={isTtsTestDisabled}
                className="w-full mt-4 flex items-center justify-center gap-2 px-4 py-2.5 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium rounded-xl transition-colors text-sm"
            >
                {ttsTestStatus === "testing" ? (
                    <Loader2 size={14} className="animate-spin" />
                ) : (
                    <Zap size={14} />
                )}
                测试 {PROVIDER_LABELS[settings.ttsProvider]}
            </button>

            {/* TTS Test Result */}
            {ttsTestStatus !== "idle" && (
                <div className={`mt-2 text-xs p-2 rounded-lg ${ttsTestStatus === "success" ? "bg-emerald-500/20 text-emerald-400" :
                        ttsTestStatus === "error" ? "bg-red-500/20 text-red-400" :
                            "bg-neutral-700 text-neutral-300"
                    }`}>
                    {ttsTestMessage}
                </div>
            )}
        </div>
    );
}
