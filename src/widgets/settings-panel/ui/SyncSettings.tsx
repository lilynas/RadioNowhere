"use client";

import React, { useRef, useState } from 'react';
import {
    AlertCircle,
    CheckCircle,
    ChevronDown,
    Cloud,
    CloudDownload,
    CloudUpload,
    Download,
    Eye,
    EyeOff,
    Loader2,
    Upload,
    Wifi,
} from 'lucide-react';
import {
    IApiSettings,
    parseSettingsImport,
    serializeSettingsExport,
} from '@shared/services/storage-service/settings';
import {
    IWebDavConfig,
    getWebDavConfig,
    isWebDavConfigured,
    pullSettingsFromWebDav,
    pushSettingsToWebDav,
    saveWebDavConfig,
    testWebDavConnection,
} from '@shared/services/storage-service/webdav-sync';
import { AutoSyncNotice } from '../types';

interface SyncSettingsProps {
    settings: IApiSettings;
    onImportSettings: (settings: IApiSettings) => void;
    autoSyncNotice?: AutoSyncNotice;
}

type BannerState = {
    type: 'idle' | 'loading' | 'success' | 'error';
    message: string;
};

function formatLocalTime(iso?: string): string {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function buildExportFilename(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `radio-nowhere-settings-${y}-${m}-${d}.json`;
}

export default function SyncSettings({
    settings,
    onImportSettings,
    autoSyncNotice,
}: SyncSettingsProps) {
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const [fileBanner, setFileBanner] = useState<BannerState>({ type: 'idle', message: '' });
    const [webdav, setWebdav] = useState<IWebDavConfig>(() => getWebDavConfig());
    const [webdavOpen, setWebdavOpen] = useState<boolean>(() => isWebDavConfigured(getWebDavConfig()));
    const [showPassword, setShowPassword] = useState(false);
    const [webdavBanner, setWebdavBanner] = useState<BannerState>({ type: 'idle', message: '' });
    const [busyAction, setBusyAction] = useState<'test' | 'push' | 'pull' | null>(null);

    const updateWebdav = <K extends keyof IWebDavConfig>(field: K, value: IWebDavConfig[K]) => {
        setWebdav(prev => {
            const next = { ...prev, [field]: value };
            saveWebDavConfig(next);
            return next;
        });
    };

    const handleExportJson = () => {
        try {
            const json = serializeSettingsExport(settings);
            const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = buildExportFilename();
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            setFileBanner({ type: 'success', message: '已导出 API Settings 配置文件 (.json)' });
        } catch (error) {
            setFileBanner({
                type: 'error',
                message: `导出失败：${error instanceof Error ? error.message : String(error)}`,
            });
        }
    };

    const handleImportFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;

        try {
            const text = await file.text();
            const parsed = parseSettingsImport(text);
            onImportSettings(parsed.settings);
            const timeHint = parsed.exportedAt ? `（导出于 ${formatLocalTime(parsed.exportedAt)}）` : '';
            setFileBanner({
                type: 'success',
                message: `配置已导入并自动保存${timeHint}`,
            });
        } catch (error) {
            setFileBanner({
                type: 'error',
                message: `导入失败：${error instanceof Error ? error.message : String(error)}`,
            });
        }
    };

    const handleTestWebDav = async () => {
        setBusyAction('test');
        setWebdavBanner({ type: 'loading', message: '正在测试 WebDAV 连接...' });
        saveWebDavConfig(webdav);

        const result = await testWebDavConnection(webdav);
        setBusyAction(null);
        setWebdavBanner({
            type: result.success ? 'success' : 'error',
            message: result.message,
        });
    };

    const handlePushWebDav = async () => {
        setBusyAction('push');
        setWebdavBanner({ type: 'loading', message: '正在上传配置到 WebDAV...' });
        saveWebDavConfig(webdav);
        onImportSettings(settings);

        const result = await pushSettingsToWebDav(webdav, settings);
        setBusyAction(null);
        if (result.success) {
            setWebdav(getWebDavConfig());
        }
        setWebdavBanner({
            type: result.success ? 'success' : 'error',
            message: result.message,
        });
    };

    const handlePullWebDav = async () => {
        setBusyAction('pull');
        setWebdavBanner({ type: 'loading', message: '正在从 WebDAV 拉取配置...' });
        saveWebDavConfig(webdav);

        const result = await pullSettingsFromWebDav(webdav);
        setBusyAction(null);
        if (result.success && result.parsed) {
            onImportSettings(result.parsed.settings);
            setWebdav(getWebDavConfig());
            const timeHint = result.parsed.exportedAt
                ? `（云端更新于 ${formatLocalTime(result.parsed.exportedAt)}）`
                : '';
            setWebdavBanner({
                type: 'success',
                message: `${result.message}${timeHint}`,
            });
        } else {
            setWebdavBanner({
                type: 'error',
                message: result.message,
            });
        }
    };

    const configured = isWebDavConfigured(webdav);
    const latestSyncedAt = autoSyncNotice?.syncedAt && autoSyncNotice.syncedAt > webdav.lastSyncedAt
        ? autoSyncNotice.syncedAt
        : webdav.lastSyncedAt;
    const latestSyncAction = autoSyncNotice?.syncedAt && autoSyncNotice.syncedAt > webdav.lastSyncedAt
        ? 'push'
        : webdav.lastSyncAction;
    const activeWebdavBanner =
        webdavBanner.type !== 'idle'
            ? webdavBanner
            : autoSyncNotice && autoSyncNotice.type !== 'idle'
                ? {
                      type: autoSyncNotice.type === 'syncing' ? 'loading' : autoSyncNotice.type,
                      message: autoSyncNotice.message,
                  }
                : null;

    return (
        <section className="space-y-4 border-t border-neutral-800 pt-4" aria-label="配置导出与跨平台同步">
            <div className="space-y-1">
                <h3 className="text-sm font-medium text-neutral-200">配置导出与跨平台同步</h3>
                <p className="text-xs leading-5 text-neutral-400">
                    支持导出/导入本地 JSON 备份，或通过 WebDAV 在电脑、手机等设备间同步 API Settings。
                </p>
            </div>

            {/* Local Export / Import */}
            <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2.5">
                    <button
                        type="button"
                        onClick={handleExportJson}
                        className="flex items-center justify-center gap-2 px-3 py-2.5 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded-xl text-sm text-neutral-200 transition-colors"
                    >
                        <Download size={15} className="text-emerald-400" />
                        导出 JSON
                    </button>
                    <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center justify-center gap-2 px-3 py-2.5 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded-xl text-sm text-neutral-200 transition-colors"
                    >
                        <Upload size={15} className="text-emerald-400" />
                        导入 JSON
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,application/json"
                        onChange={handleImportFileChange}
                        className="hidden"
                    />
                </div>
                <p className="text-[11px] text-neutral-500">
                    导出的文件包含 API Key 等敏感凭据，请勿分享给他人或上传至公开仓库。
                </p>
                {fileBanner.type !== 'idle' && (
                    <div
                        role="status"
                        className={`flex items-center gap-2 p-2.5 rounded-xl text-xs ${
                            fileBanner.type === 'success'
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20'
                                : 'bg-red-500/15 text-red-300 border border-red-500/20'
                        }`}
                    >
                        {fileBanner.type === 'success' ? <CheckCircle size={14} className="shrink-0" /> : <AlertCircle size={14} className="shrink-0" />}
                        <span>{fileBanner.message}</span>
                    </div>
                )}
            </div>

            {/* WebDAV Cross-Platform Sync */}
            <div className="rounded-xl border border-neutral-800 bg-neutral-800/40 overflow-hidden">
                <button
                    type="button"
                    onClick={() => setWebdavOpen(prev => !prev)}
                    className="w-full flex items-center justify-between px-3.5 py-3 text-left hover:bg-neutral-800/70 transition-colors"
                >
                    <div className="flex items-center gap-2">
                        <Cloud size={16} className="text-emerald-400" />
                        <span className="text-sm font-medium text-neutral-200">WebDAV 同步</span>
                        <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-md ${
                                configured
                                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                                    : 'bg-neutral-700/70 text-neutral-400'
                            }`}
                        >
                            {configured ? '已配置' : '未配置'}
                        </span>
                    </div>
                    <ChevronDown
                        size={16}
                        className={`text-neutral-400 transition-transform ${webdavOpen ? 'rotate-180' : ''}`}
                    />
                </button>

                {webdavOpen && (
                    <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-neutral-800/80">
                        <div className="space-y-1.5">
                            <label htmlFor="webdav-server-url" className="text-xs text-neutral-400">
                                WebDAV 服务器地址
                            </label>
                            <input
                                id="webdav-server-url"
                                type="url"
                                value={webdav.serverUrl}
                                onChange={e => updateWebdav('serverUrl', e.target.value)}
                                placeholder="https://dav.jianguoyun.com/dav/"
                                autoComplete="off"
                                spellCheck={false}
                                className="w-full px-3 py-2 bg-neutral-900/80 border border-neutral-700 rounded-xl text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
                            />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div className="space-y-1.5">
                                <label htmlFor="webdav-username" className="text-xs text-neutral-400">
                                    用户名
                                </label>
                                <input
                                    id="webdav-username"
                                    type="text"
                                    value={webdav.username}
                                    onChange={e => updateWebdav('username', e.target.value)}
                                    placeholder="邮箱 / 账号"
                                    autoComplete="off"
                                    spellCheck={false}
                                    className="w-full px-3 py-2 bg-neutral-900/80 border border-neutral-700 rounded-xl text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label htmlFor="webdav-password" className="text-xs text-neutral-400">
                                    密码 / 应用密码
                                </label>
                                <div className="relative">
                                    <input
                                        id="webdav-password"
                                        type={showPassword ? 'text' : 'password'}
                                        value={webdav.password}
                                        onChange={e => updateWebdav('password', e.target.value)}
                                        placeholder="应用专用密码"
                                        autoComplete="off"
                                        spellCheck={false}
                                        className="w-full px-3 py-2 pr-9 bg-neutral-900/80 border border-neutral-700 rounded-xl text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword(prev => !prev)}
                                        aria-label={showPassword ? '隐藏密码' : '显示密码'}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-200"
                                    >
                                        {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <label htmlFor="webdav-remote-path" className="text-xs text-neutral-400">
                                远程文件路径
                            </label>
                            <input
                                id="webdav-remote-path"
                                type="text"
                                value={webdav.remotePath}
                                onChange={e => updateWebdav('remotePath', e.target.value)}
                                placeholder="RadioNowhere/api-settings.json"
                                autoComplete="off"
                                spellCheck={false}
                                className="w-full px-3 py-2 bg-neutral-900/80 border border-neutral-700 rounded-xl text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
                            />
                        </div>

                        <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={webdav.autoSync}
                                onChange={e => updateWebdav('autoSync', e.target.checked)}
                                className="rounded border-neutral-600 bg-neutral-900 accent-emerald-500"
                            />
                            保存设置（Save）时自动上传到 WebDAV
                        </label>

                        <div className="grid grid-cols-3 gap-2 pt-1">
                            <button
                                type="button"
                                onClick={handleTestWebDav}
                                disabled={!configured || busyAction !== null}
                                className="flex items-center justify-center gap-1.5 px-2.5 py-2 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-50 disabled:cursor-not-allowed border border-neutral-700 rounded-xl text-xs text-neutral-200 transition-colors"
                            >
                                {busyAction === 'test' ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
                                测试
                            </button>
                            <button
                                type="button"
                                onClick={handlePushWebDav}
                                disabled={!configured || busyAction !== null}
                                className="flex items-center justify-center gap-1.5 px-2.5 py-2 bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl text-xs font-medium text-white transition-colors"
                            >
                                {busyAction === 'push' ? <Loader2 size={13} className="animate-spin" /> : <CloudUpload size={13} />}
                                上传云端
                            </button>
                            <button
                                type="button"
                                onClick={handlePullWebDav}
                                disabled={!configured || busyAction !== null}
                                className="flex items-center justify-center gap-1.5 px-2.5 py-2 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-50 disabled:cursor-not-allowed border border-neutral-700 rounded-xl text-xs text-emerald-400 transition-colors"
                            >
                                {busyAction === 'pull' ? <Loader2 size={13} className="animate-spin" /> : <CloudDownload size={13} />}
                                拉取覆盖
                            </button>
                        </div>

                        {activeWebdavBanner && (
                            <div
                                role="status"
                                className={`flex items-center gap-2 p-2.5 rounded-xl text-xs ${
                                    activeWebdavBanner.type === 'loading'
                                        ? 'bg-neutral-800 text-neutral-300'
                                        : activeWebdavBanner.type === 'success'
                                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20'
                                            : 'bg-red-500/15 text-red-300 border border-red-500/20'
                                }`}
                            >
                                {activeWebdavBanner.type === 'loading' && <Loader2 size={14} className="animate-spin shrink-0" />}
                                {activeWebdavBanner.type === 'success' && <CheckCircle size={14} className="shrink-0" />}
                                {activeWebdavBanner.type === 'error' && <AlertCircle size={14} className="shrink-0" />}
                                <span>{activeWebdavBanner.message}</span>
                            </div>
                        )}

                        {latestSyncedAt && (
                            <p className="text-[11px] text-neutral-400">
                                上次同步：{formatLocalTime(latestSyncedAt)}
                                {latestSyncAction === 'push' ? '（已上传）' : latestSyncAction === 'pull' ? '（已拉取）' : ''}
                            </p>
                        )}

                        <p className="text-[11px] leading-4 text-neutral-500">
                            支持坚果云、Nextcloud、Alist、Synology 等标准 WebDAV 服务（坚果云请在账户安全中生成应用密码）。WebDAV 凭据仅保存在本机浏览器，不会随 API 配置上传。
                        </p>
                    </div>
                )}
            </div>
        </section>
    );
}
