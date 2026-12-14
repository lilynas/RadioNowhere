"use client";

import React from 'react';
import { motion } from 'framer-motion';
import { Zap, Loader2 } from 'lucide-react';
import { IApiSettings, TTSProvider } from '@shared/services/storage-service/settings';
import { OPENAI_TTS_VOICES } from '@features/tts/lib/openai-tts';
import { FISH_TTS_MODELS } from '@features/tts/lib/fish-tts';
import { TestStatus } from '../types';

interface TTSSettingsProps {
    settings: IApiSettings;
    ttsTestStatus: TestStatus;
    ttsTestMessage: string;
    onSettingChange: (field: keyof IApiSettings, value: string | boolean | number) => void;
    onTtsTest: () => Promise<void>;
}

const PROVIDER_LABELS: Record<TTSProvider, string> = {
    gemini: "Gemini TTS",
    microsoft: "微软 TTS",
    openai: "OpenAI TTS",
    fish: "Fish Audio",
};

const PROVIDER_DESC: Record<TTSProvider, string> = {
    gemini: "Google Gemini 原生 TTS，支持情感表达和多音色",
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
    const isGeminiTts = settings.ttsProvider === 'gemini';
    const isOpenAiTts = settings.ttsProvider === 'openai';
    const isFishTts = settings.ttsProvider === 'fish';
    const useVertex = isGeminiTts && settings.ttsUseVertex && settings.apiType === 'vertexai';
    const hasDirectKey = Boolean(settings.ttsApiKey || settings.apiKey);
    const hasVertexConfig = Boolean(settings.apiKey && settings.gcpProject && settings.gcpLocation);
    const hasOpenAiKey = Boolean(settings.openaiTtsApiKey || settings.apiKey);
    const hasFishKey = Boolean(settings.fishTtsApiKey?.trim());

    const isTtsTestDisabled =
        ttsTestStatus === "testing" ||
        (isGeminiTts && (useVertex ? !hasVertexConfig : !hasDirectKey)) ||
        (isOpenAiTts && !hasOpenAiKey) ||
        (isFishTts && !hasFishKey);

    return (
        <div className="border-t border-neutral-800 pt-4">
            <h3 className="text-sm font-semibold text-neutral-300 mb-3">🎤 TTS Settings</h3>

            {/* TTS Provider Selector */}
            <div className="space-y-2 mb-4">
                <label className="text-sm font-medium text-neutral-400">TTS 渠道</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(["gemini", "microsoft", "openai", "fish"] as TTSProvider[]).map((provider) => (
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
