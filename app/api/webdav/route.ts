import { NextRequest, NextResponse } from 'next/server';
import {
    buildWebDavTargetUrl,
    getWebDavParentDirUrls,
    normalizeWebDavServerUrl,
} from '@shared/services/storage-service/webdav-sync';

type WebDavAction = 'test' | 'upload' | 'download';

interface WebDavRequestBody {
    action?: WebDavAction;
    serverUrl?: string;
    username?: string;
    password?: string;
    remotePath?: string;
    content?: string;
}

const REQUEST_TIMEOUT_MS = 15_000;

function buildAuthHeaders(username: string, password: string): Record<string, string> {
    const headers: Record<string, string> = {
        'User-Agent': 'RadioNowhere-WebDAV/1.0',
    };
    if (username || password) {
        const token = Buffer.from(`${username}:${password}`, 'utf-8').toString('base64');
        headers['Authorization'] = `Basic ${token}`;
    }
    return headers;
}

function formatStatusError(status: number, actionLabel: string): string {
    if (status === 401) {
        return `${actionLabel}失败 (401)：用户名或应用密码错误`;
    }
    if (status === 403) {
        return `${actionLabel}失败 (403)：无权访问该 WebDAV 路径`;
    }
    if (status === 404) {
        return `${actionLabel}失败 (404)：远程路径不存在`;
    }
    if (status === 409) {
        return `${actionLabel}失败 (409)：父目录不存在或路径冲突`;
    }
    return `${actionLabel}失败 (HTTP ${status})`;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function ensureParentDirectories(
    serverUrl: string,
    remotePath: string,
    authHeaders: Record<string, string>,
): Promise<void> {
    const dirs = getWebDavParentDirUrls(serverUrl, remotePath);
    for (const dirUrl of dirs) {
        const res = await fetchWithTimeout(dirUrl, {
            method: 'MKCOL',
            headers: authHeaders,
        });
        // 201 Created = created; 405 Method Not Allowed / 301 / 409 = already exists on most WebDAV servers
        if (res.status === 401 || res.status === 403) {
            throw new Error(formatStatusError(res.status, '创建目录'));
        }
    }
}

/**
 * WebDAV Proxy Route
 *
 * POST /api/webdav
 * Body: { action: 'test' | 'upload' | 'download', serverUrl, username, password, remotePath, content? }
 */
export async function POST(request: NextRequest) {
    try {
        const body = (await request.json()) as WebDavRequestBody;
        const { action, serverUrl, username = '', password = '', remotePath = '', content } = body;

        if (!action || !['test', 'upload', 'download'].includes(action)) {
            return NextResponse.json({ ok: false, error: '无效的 WebDAV 操作类型' }, { status: 400 });
        }

        let normalizedBaseUrl: string;
        try {
            normalizedBaseUrl = normalizeWebDavServerUrl(serverUrl || '');
        } catch (err) {
            return NextResponse.json(
                { ok: false, error: err instanceof Error ? err.message : '无效的服务器地址' },
                { status: 400 },
            );
        }

        const authHeaders = buildAuthHeaders(username, password);

        if (action === 'test') {
            // PROPFIND Depth: 0 is the standard WebDAV auth & existence check (returns 207 or 200)
            let res = await fetchWithTimeout(normalizedBaseUrl, {
                method: 'PROPFIND',
                headers: {
                    ...authHeaders,
                    Depth: '0',
                },
            });

            // Some minimalist WebDAV servers reject PROPFIND without body or prefer OPTIONS
            if (res.status === 405 || res.status === 400) {
                res = await fetchWithTimeout(normalizedBaseUrl, {
                    method: 'OPTIONS',
                    headers: authHeaders,
                });
            }

            if (res.ok || res.status === 207) {
                return NextResponse.json({
                    ok: true,
                    status: res.status,
                    message: 'WebDAV 连接成功，凭据有效',
                });
            }

            return NextResponse.json(
                { ok: false, error: formatStatusError(res.status, '连接测试') },
                { status: res.status >= 400 && res.status < 600 ? res.status : 502 },
            );
        }

        const targetUrl = buildWebDavTargetUrl(normalizedBaseUrl, remotePath);

        if (action === 'upload') {
            if (typeof content !== 'string' || !content.trim()) {
                return NextResponse.json({ ok: false, error: '上传内容不能为空' }, { status: 400 });
            }

            try {
                await ensureParentDirectories(normalizedBaseUrl, remotePath, authHeaders);
            } catch (err) {
                return NextResponse.json(
                    { ok: false, error: err instanceof Error ? err.message : String(err) },
                    { status: 403 },
                );
            }

            const res = await fetchWithTimeout(targetUrl, {
                method: 'PUT',
                headers: {
                    ...authHeaders,
                    'Content-Type': 'application/json; charset=utf-8',
                },
                body: content,
            });

            if (res.ok || res.status === 201 || res.status === 204) {
                return NextResponse.json({
                    ok: true,
                    status: res.status,
                    message: '配置已成功上传到 WebDAV',
                });
            }

            return NextResponse.json(
                { ok: false, error: formatStatusError(res.status, '上传配置') },
                { status: res.status >= 400 && res.status < 600 ? res.status : 502 },
            );
        }

        // action === 'download'
        const res = await fetchWithTimeout(targetUrl, {
            method: 'GET',
            headers: authHeaders,
        });

        if (res.status === 404) {
            return NextResponse.json(
                { ok: false, exists: false, error: '远程配置文件不存在' },
                { status: 404 },
            );
        }

        if (!res.ok) {
            return NextResponse.json(
                { ok: false, error: formatStatusError(res.status, '拉取配置') },
                { status: res.status >= 400 && res.status < 600 ? res.status : 502 },
            );
        }

        const text = await res.text();
        return NextResponse.json({
            ok: true,
            exists: true,
            content: text,
        });
    } catch (error) {
        const isAbort = error instanceof Error && error.name === 'AbortError';
        const message = isAbort
            ? 'WebDAV 请求超时，请检查服务器地址和网络连接'
            : `WebDAV 请求失败: ${error instanceof Error ? error.message : String(error)}`;
        return NextResponse.json({ ok: false, error: message }, { status: isAbort ? 504 : 502 });
    }
}
