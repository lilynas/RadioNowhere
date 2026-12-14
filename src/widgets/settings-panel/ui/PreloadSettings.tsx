"use client";

import React from 'react';
import { IApiSettings } from '@shared/services/storage-service/settings';

interface PreloadSettingsProps {
    settings: IApiSettings;
    onSettingChange: (field: keyof IApiSettings, value: string | number) => void;
}

export default function PreloadSettings({
    settings,
    onSettingChange,
}: PreloadSettingsProps) {
    return (
        <div className="space-y-3 pt-3 border-t border-neutral-800">
            <label className="text-sm font-medium text-neutral-400">预加载设置</label>
            <div className="space-y-2">
                <div className="flex items-center justify-between">
                    <span className="text-xs text-neutral-500">提前准备节目数量</span>
                    <span className="text-sm font-mono text-emerald-400">{settings.preloadBlockCount}</span>
                </div>
                <input
                    type="range"
                    min={1}
                    max={10}
                    value={settings.preloadBlockCount}
                    onChange={(e) => onSettingChange("preloadBlockCount", parseInt(e.target.value))}
                    className="w-full h-2 bg-neutral-700 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                />
                <div className="flex justify-between text-[10px] text-neutral-600">
                    <span>1 (省内存)</span>
                    <span className="text-emerald-500">推荐: 3</span>
                    <span>10 (流畅)</span>
                </div>
                <p className="text-xs text-neutral-500">
                    数值越大播放越流畅，但消耗更多内存和 API 调用
                </p>
            </div>

            {/* 现实世界感知：天气城市 & 自定义新闻源 */}
            <div className="space-y-3 pt-4 border-t border-neutral-800">
                <label className="text-sm font-medium text-neutral-300">🌍 现实世界感知（天气与新闻源）</label>

                <div className="space-y-1.5">
                    <label className="text-xs text-neutral-400">实时天气城市（Open-Meteo 免 Key）</label>
                    <input
                        type="text"
                        value={settings.weatherCity}
                        onChange={(e) => onSettingChange("weatherCity", e.target.value)}
                        placeholder="如：上海、北京、Tokyo（留空不播报天气）"
                        className="w-full px-3 py-2 bg-neutral-800 border border-neutral-700 rounded-xl text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
                    />
                </div>

                <div className="space-y-1.5">
                    <label className="text-xs text-neutral-400">自定义新闻源 / DailyHotApi / RSSHub（可选）</label>
                    <input
                        type="text"
                        value={settings.customNewsEndpoint}
                        onChange={(e) => onSettingChange("customNewsEndpoint", e.target.value)}
                        placeholder="留空默认聚合中新网/IT之家/BBC中文/V2EX/HN"
                        className="w-full px-3 py-2 bg-neutral-800 border border-neutral-700 rounded-xl text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
                    />
                </div>
            </div>
        </div>
    );
}
