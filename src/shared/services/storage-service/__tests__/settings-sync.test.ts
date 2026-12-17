// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_SETTINGS,
    SETTINGS_EXPORT_APP,
    SETTINGS_EXPORT_VERSION,
    normalizeSettings,
    parseSettingsImport,
    serializeSettingsExport,
} from '../settings';
import {
    DEFAULT_WEBDAV_CONFIG,
    buildWebDavTargetUrl,
    clearWebDavConfig,
    getWebDavConfig,
    getWebDavParentDirUrls,
    isWebDavConfigured,
    normalizeWebDavPath,
    normalizeWebDavServerUrl,
    pullSettingsFromWebDav,
    pushSettingsToWebDav,
    saveWebDavConfig,
    testWebDavConnection,
} from '../webdav-sync';
import { POST as webdavRoutePost } from '../../../../../app/api/webdav/route';
import { NextRequest } from 'next/server';

describe('API Settings export / import', () => {
    it('serializes and parses a versioned settings payload cleanly', () => {
        const custom = {
            ...DEFAULT_SETTINGS,
            apiType: 'gemini' as const,
            apiKey: 'AIza-test-key',
            endpoint: 'https://generativelanguage.googleapis.com',
            modelName: 'gemini-2.5-flash',
            ttsProvider: 'azure' as const,
            azureTtsRegion: 'eastasia',
            azureTtsVoiceMap: { host1: 'zh-CN-YunxiNeural' },
            weatherCity: '上海',
            preloadBlockCount: 5,
        };

        const raw = serializeSettingsExport(custom);
        const parsed = parseSettingsImport(raw);

        expect(parsed.version).toBe(SETTINGS_EXPORT_VERSION);
        expect(parsed.exportedAt).toBeTruthy();
        expect(parsed.settings.apiType).toBe('gemini');
        expect(parsed.settings.apiKey).toBe('AIza-test-key');
        expect(parsed.settings.ttsProvider).toBe('azure');
        expect(parsed.settings.azureTtsRegion).toBe('eastasia');
        expect(parsed.settings.azureTtsVoiceMap).toEqual({ host1: 'zh-CN-YunxiNeural' });
        expect(parsed.settings.weatherCity).toBe('上海');
        expect(parsed.settings.preloadBlockCount).toBe(5);
    });

    it('accepts raw IApiSettings objects and fills missing defaults', () => {
        const parsed = parseSettingsImport(JSON.stringify({
            apiType: 'openai',
            endpoint: 'https://api.deepseek.com',
            apiKey: 'sk-abc',
            preloadBlockCount: 99,
        }));

        expect(parsed.settings.apiType).toBe('openai');
        expect(parsed.settings.endpoint).toBe('https://api.deepseek.com');
        expect(parsed.settings.apiKey).toBe('sk-abc');
        expect(parsed.settings.preloadBlockCount).toBe(10); // clamped to 1..10
        expect(parsed.settings.ttsProvider).toBe(DEFAULT_SETTINGS.ttsProvider);
    });

    it('rejects invalid JSON, wrong app identifier, or unrecognized objects', () => {
        expect(() => parseSettingsImport('not json')).toThrow(/JSON/);
        expect(() => parseSettingsImport('[]')).toThrow(/对象/);
        expect(() => parseSettingsImport(JSON.stringify({ foo: 'bar' }))).toThrow(/未识别/);
        expect(() => parseSettingsImport(JSON.stringify({
            app: 'other-app',
            version: 1,
            settings: { apiKey: 'sk-1' },
        }))).toThrow(/other-app/);
    });

    it('sanitizes invalid enum values in normalizeSettings', () => {
        const normalized = normalizeSettings({
            apiType: 'invalid-provider',
            ttsProvider: 'unknown-tts',
            fishTtsLatency: 'turbo',
            preloadBlockCount: 0,
            jamendoClientId: '  abc123  ',
        });

        expect(normalized.apiType).toBe(DEFAULT_SETTINGS.apiType);
        expect(normalized.ttsProvider).toBe(DEFAULT_SETTINGS.ttsProvider);
        expect(normalized.fishTtsLatency).toBe(DEFAULT_SETTINGS.fishTtsLatency);
        expect(normalized.preloadBlockCount).toBe(1);
        expect(normalized.jamendoClientId).toBe('abc123');
    });
});

describe('WebDAV URL & path helpers', () => {
    it('normalizes remote paths and strips traversal segments', () => {
        expect(normalizeWebDavPath('/RadioNowhere/api-settings.json')).toBe('RadioNowhere/api-settings.json');
        expect(normalizeWebDavPath('..\\RadioNowhere\\..\\backup\\settings.json')).toBe('RadioNowhere/backup/settings.json');
        expect(normalizeWebDavPath('')).toBe(DEFAULT_WEBDAV_CONFIG.remotePath);
    });

    it('validates server URL protocol and joins target + parent dir URLs', () => {
        expect(normalizeWebDavServerUrl('https://dav.jianguoyun.com/dav')).toBe('https://dav.jianguoyun.com/dav/');
        expect(() => normalizeWebDavServerUrl('ftp://example.com/dav')).toThrow(/http/);
        expect(() => normalizeWebDavServerUrl('not-a-url')).toThrow(/无效/);

        expect(buildWebDavTargetUrl('https://dav.jianguoyun.com/dav', 'RadioNowhere/my config.json'))
            .toBe('https://dav.jianguoyun.com/dav/RadioNowhere/my%20config.json');

        expect(getWebDavParentDirUrls('https://dav.jianguoyun.com/dav/', 'a/b/settings.json')).toEqual([
            'https://dav.jianguoyun.com/dav/a/',
            'https://dav.jianguoyun.com/dav/a/b/',
        ]);
        expect(getWebDavParentDirUrls('https://dav.jianguoyun.com/dav/', 'settings.json')).toEqual([]);
    });
});

describe('WebDAV storage and client sync actions', () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
        clearWebDavConfig();
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        vi.restoreAllMocks();
    });

    it('persists and reads WebDAV config in localStorage', () => {
        expect(getWebDavConfig()).toEqual(DEFAULT_WEBDAV_CONFIG);
        expect(isWebDavConfigured(DEFAULT_WEBDAV_CONFIG)).toBe(false);

        const cfg = {
            ...DEFAULT_WEBDAV_CONFIG,
            serverUrl: 'https://dav.jianguoyun.com/dav/',
            username: 'user@example.com',
            password: 'app-password',
            autoSync: true,
        };
        saveWebDavConfig(cfg);

        expect(getWebDavConfig()).toEqual(cfg);
        expect(isWebDavConfigured(cfg)).toBe(true);
    });

    it('tests connection, pushes settings, and pulls settings via /api/webdav', async () => {
        const cfg = {
            ...DEFAULT_WEBDAV_CONFIG,
            serverUrl: 'https://dav.jianguoyun.com/dav/',
            username: 'alice',
            password: 'secret',
        };
        const exported = serializeSettingsExport({ ...DEFAULT_SETTINGS, apiKey: 'sk-synced', modelName: 'gpt-4.1' });

        globalThis.fetch = vi.fn(async (_input, init) => {
            const payload = JSON.parse(String(init?.body || '{}'));
            if (payload.action === 'test') {
                return new Response(JSON.stringify({ ok: true, message: 'WebDAV 连接成功' }), { status: 200 });
            }
            if (payload.action === 'upload') {
                return new Response(JSON.stringify({ ok: true, message: '上传成功' }), { status: 200 });
            }
            if (payload.action === 'download') {
                return new Response(JSON.stringify({ ok: true, exists: true, content: exported }), { status: 200 });
            }
            return new Response(JSON.stringify({ ok: false }), { status: 400 });
        }) as typeof fetch;

        const testRes = await testWebDavConnection(cfg);
        expect(testRes.success).toBe(true);

        const pushRes = await pushSettingsToWebDav(cfg, { ...DEFAULT_SETTINGS, apiKey: 'sk-synced' });
        expect(pushRes.success).toBe(true);
        expect(getWebDavConfig().lastSyncAction).toBe('push');

        const pullRes = await pullSettingsFromWebDav(cfg);
        expect(pullRes.success).toBe(true);
        expect(pullRes.parsed?.settings.apiKey).toBe('sk-synced');
        expect(pullRes.parsed?.settings.modelName).toBe('gpt-4.1');
        expect(getWebDavConfig().lastSyncAction).toBe('pull');
    });

    it('handles 404 gracefully when remote file does not exist yet', async () => {
        const cfg = {
            ...DEFAULT_WEBDAV_CONFIG,
            serverUrl: 'https://dav.jianguoyun.com/dav/',
            username: 'alice',
            password: 'secret',
        };

        globalThis.fetch = vi.fn(async () =>
            new Response(JSON.stringify({ ok: false, exists: false }), { status: 404 }),
        ) as typeof fetch;

        const pullRes = await pullSettingsFromWebDav(cfg);
        expect(pullRes.success).toBe(false);
        expect(pullRes.notFound).toBe(true);
    });
});

describe('/api/webdav route handler', () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
        globalThis.fetch = originalFetch;
        vi.restoreAllMocks();
    });

    it('runs MKCOL for parent directories and PUT for upload with Basic Auth', async () => {
        const calls: Array<{ url: string; method?: string; auth?: string }> = [];
        globalThis.fetch = vi.fn(async (input, init) => {
            const headers = init?.headers as Record<string, string>;
            calls.push({ url: String(input), method: init?.method, auth: headers?.Authorization });
            return new Response('', { status: 201 });
        }) as typeof fetch;

        const req = new NextRequest('http://localhost/api/webdav', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'upload',
                serverUrl: 'https://dav.example.com/dav',
                username: 'bob',
                password: 'pw',
                remotePath: 'RadioNowhere/api-settings.json',
                content: JSON.stringify({ app: SETTINGS_EXPORT_APP, version: 1, settings: DEFAULT_SETTINGS }),
            }),
        });

        const res = await webdavRoutePost(req);
        const data = await res.json();

        expect(res.status).toBe(200);
        expect(data.ok).toBe(true);
        expect(calls).toHaveLength(2);
        expect(calls[0]).toMatchObject({
            url: 'https://dav.example.com/dav/RadioNowhere/',
            method: 'MKCOL',
            auth: `Basic ${Buffer.from('bob:pw').toString('base64')}`,
        });
        expect(calls[1]).toMatchObject({
            url: 'https://dav.example.com/dav/RadioNowhere/api-settings.json',
            method: 'PUT',
        });
    });

    it('returns clear 401 error on invalid WebDAV credentials', async () => {
        globalThis.fetch = vi.fn(async () => new Response('Unauthorized', { status: 401 })) as typeof fetch;

        const req = new NextRequest('http://localhost/api/webdav', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                action: 'test',
                serverUrl: 'https://dav.example.com/dav/',
                username: 'bob',
                password: 'wrong',
            }),
        });

        const res = await webdavRoutePost(req);
        const data = await res.json();

        expect(res.status).toBe(401);
        expect(data.ok).toBe(false);
        expect(data.error).toContain('401');
    });
});
