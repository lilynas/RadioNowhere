/**
 * WebDAV Sync Service - Cross-platform API Settings sync via WebDAV
 *
 * Stores WebDAV connection settings separately from IApiSettings so
 * exporting/syncing API settings never overwrites per-device WebDAV credentials.
 */

import {
    IApiSettings,
    IParsedSettingsImport,
    parseSettingsImport,
    serializeSettingsExport,
} from './settings';

const WEBDAV_STORAGE_KEY = 'radio_nowhere_webdav_sync';

export type WebDavSyncAction = 'push' | 'pull' | '';

export interface IWebDavConfig {
    serverUrl: string;          // e.g. https://dav.jianguoyun.com/dav/
    username: string;
    password: string;
    remotePath: string;         // e.g. RadioNowhere/api-settings.json
    autoSync: boolean;          // Push automatically when saving API settings
    lastSyncedAt: string;       // ISO timestamp of last successful push/pull
    lastSyncAction: WebDavSyncAction;
}

export const DEFAULT_WEBDAV_CONFIG: IWebDavConfig = {
    serverUrl: '',
    username: '',
    password: '',
    remotePath: 'RadioNowhere/api-settings.json',
    autoSync: false,
    lastSyncedAt: '',
    lastSyncAction: '',
};

export interface WebDavActionResult {
    success: boolean;
    message: string;
    syncedAt?: string;
}

export interface WebDavPullResult extends WebDavActionResult {
    parsed?: IParsedSettingsImport;
    notFound?: boolean;
}

/**
 * Normalize and sanitize a WebDAV remote file path (no leading slash, no traversal).
 */
export function normalizeWebDavPath(remotePath: string): string {
    const cleaned = (remotePath || '')
        .trim()
        .replace(/\\/g, '/')
        .split('/')
        .filter(seg => seg.length > 0 && seg !== '.' && seg !== '..')
        .join('/');

    return cleaned || DEFAULT_WEBDAV_CONFIG.remotePath;
}

/**
 * Validate and normalize a WebDAV base URL (must be http:// or https://).
 */
export function normalizeWebDavServerUrl(serverUrl: string): string {
    const trimmed = (serverUrl || '').trim();
    if (!trimmed) {
        throw new Error('请填写 WebDAV 服务器地址');
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        throw new Error('WebDAV 服务器地址格式无效');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('WebDAV 服务器地址必须以 http:// 或 https:// 开头');
    }

    // Ensure trailing slash for directory joining
    return parsed.toString().replace(/\/+$/, '') + '/';
}

/**
 * Build full target URL for the remote file.
 */
export function buildWebDavTargetUrl(serverUrl: string, remotePath: string): string {
    const base = normalizeWebDavServerUrl(serverUrl);
    const normalizedPath = normalizeWebDavPath(remotePath);
    const encodedPath = normalizedPath
        .split('/')
        .map(segment => encodeURIComponent(segment))
        .join('/');

    return `${base}${encodedPath}`;
}

/**
 * Return intermediate parent directory URLs (shallowest to deepest) for MKCOL.
 */
export function getWebDavParentDirUrls(serverUrl: string, remotePath: string): string[] {
    const base = normalizeWebDavServerUrl(serverUrl);
    const segments = normalizeWebDavPath(remotePath).split('/');
    if (segments.length <= 1) {
        return [];
    }

    const dirs: string[] = [];
    let current = base;
    for (let i = 0; i < segments.length - 1; i++) {
        current = `${current}${encodeURIComponent(segments[i])}/`;
        dirs.push(current);
    }
    return dirs;
}

/**
 * Read WebDAV config from LocalStorage.
 */
export function getWebDavConfig(): IWebDavConfig {
    if (typeof window === 'undefined') {
        return { ...DEFAULT_WEBDAV_CONFIG };
    }

    try {
        const stored = localStorage.getItem(WEBDAV_STORAGE_KEY);
        if (!stored) {
            return { ...DEFAULT_WEBDAV_CONFIG };
        }
        const parsed = JSON.parse(stored) as Partial<IWebDavConfig>;
        return {
            serverUrl: typeof parsed.serverUrl === 'string' ? parsed.serverUrl : DEFAULT_WEBDAV_CONFIG.serverUrl,
            username: typeof parsed.username === 'string' ? parsed.username : DEFAULT_WEBDAV_CONFIG.username,
            password: typeof parsed.password === 'string' ? parsed.password : DEFAULT_WEBDAV_CONFIG.password,
            remotePath: typeof parsed.remotePath === 'string' && parsed.remotePath.trim()
                ? parsed.remotePath
                : DEFAULT_WEBDAV_CONFIG.remotePath,
            autoSync: typeof parsed.autoSync === 'boolean' ? parsed.autoSync : DEFAULT_WEBDAV_CONFIG.autoSync,
            lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : '',
            lastSyncAction: parsed.lastSyncAction === 'push' || parsed.lastSyncAction === 'pull'
                ? parsed.lastSyncAction
                : '',
        };
    } catch (e) {
        console.error('Failed to parse WebDAV config:', e);
        return { ...DEFAULT_WEBDAV_CONFIG };
    }
}

/**
 * Save WebDAV config to LocalStorage.
 */
export function saveWebDavConfig(config: IWebDavConfig): void {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        localStorage.setItem(WEBDAV_STORAGE_KEY, JSON.stringify(config));
    } catch (e) {
        console.error('Failed to save WebDAV config:', e);
    }
}

/**
 * Clear WebDAV config from LocalStorage.
 */
export function clearWebDavConfig(): void {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        localStorage.removeItem(WEBDAV_STORAGE_KEY);
    } catch (e) {
        console.error('Failed to clear WebDAV config:', e);
    }
}

/**
 * Check if minimum required WebDAV fields are filled.
 */
export function isWebDavConfigured(config: IWebDavConfig): boolean {
    return Boolean(config.serverUrl.trim() && config.username.trim() && config.password.trim());
}

/**
 * Test connectivity and credentials against the WebDAV server via /api/webdav.
 */
export async function testWebDavConnection(config: IWebDavConfig): Promise<WebDavActionResult> {
    try {
        const serverUrl = normalizeWebDavServerUrl(config.serverUrl);
        const remotePath = normalizeWebDavPath(config.remotePath);

        const response = await fetch('/api/webdav', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'test',
                serverUrl,
                username: config.username,
                password: config.password,
                remotePath,
            }),
        });

        const data = await response.json().catch(() => ({}));
        if (response.ok && data.ok) {
            return {
                success: true,
                message: data.message || 'WebDAV 连接成功',
            };
        }

        return {
            success: false,
            message: data.error || `连接失败 (${response.status})`,
        };
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : String(error),
        };
    }
}

/**
 * Upload API settings JSON to WebDAV.
 */
export async function pushSettingsToWebDav(
    config: IWebDavConfig,
    settings: IApiSettings,
): Promise<WebDavActionResult> {
    try {
        const serverUrl = normalizeWebDavServerUrl(config.serverUrl);
        const remotePath = normalizeWebDavPath(config.remotePath);
        const content = serializeSettingsExport(settings);

        const response = await fetch('/api/webdav', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'upload',
                serverUrl,
                username: config.username,
                password: config.password,
                remotePath,
                content,
            }),
        });

        const data = await response.json().catch(() => ({}));
        if (response.ok && data.ok) {
            const syncedAt = new Date().toISOString();
            saveWebDavConfig({
                ...config,
                lastSyncedAt: syncedAt,
                lastSyncAction: 'push',
            });
            return {
                success: true,
                message: data.message || '已上传配置到 WebDAV',
                syncedAt,
            };
        }

        return {
            success: false,
            message: data.error || `上传失败 (${response.status})`,
        };
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : String(error),
        };
    }
}

/**
 * Download and parse API settings JSON from WebDAV.
 */
export async function pullSettingsFromWebDav(config: IWebDavConfig): Promise<WebDavPullResult> {
    try {
        const serverUrl = normalizeWebDavServerUrl(config.serverUrl);
        const remotePath = normalizeWebDavPath(config.remotePath);

        const response = await fetch('/api/webdav', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'download',
                serverUrl,
                username: config.username,
                password: config.password,
                remotePath,
            }),
        });

        const data = await response.json().catch(() => ({}));

        if (response.status === 404 || data.exists === false) {
            return {
                success: false,
                notFound: true,
                message: '云端尚未找到配置文件，请先在源设备点击「上传到云端」',
            };
        }

        if (!response.ok || !data.ok || typeof data.content !== 'string') {
            return {
                success: false,
                message: data.error || `拉取失败 (${response.status})`,
            };
        }

        const parsed = parseSettingsImport(data.content);
        const syncedAt = new Date().toISOString();
        saveWebDavConfig({
            ...config,
            lastSyncedAt: syncedAt,
            lastSyncAction: 'pull',
        });

        return {
            success: true,
            message: '已从 WebDAV 拉取并应用配置',
            parsed,
            syncedAt,
        };
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : String(error),
        };
    }
}
