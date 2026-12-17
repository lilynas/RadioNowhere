import { NextRequest, NextResponse } from 'next/server';

/**
 * API Proxy - 转发请求到外部 API 以绕过 CORS 限制
 * 
 * POST /api/proxy
 * Body: { url: string, method: string, headers: object, body?: object }
 */
export async function POST(request: NextRequest) {
    try {
        const { url, method, headers, body } = await request.json();

        if (!url) {
            return NextResponse.json(
                { error: 'URL is required' },
                { status: 400 }
            );
        }

        const fetchOptions: RequestInit = {
            method: method || 'GET',
            headers: headers || {},
        };

        if (body !== undefined && body !== null && method !== 'GET') {
            fetchOptions.body = typeof body === 'string' ? body : JSON.stringify(body);
        }

        const response = await fetch(url, fetchOptions);
        const contentType = response.headers.get('content-type') || '';

        // 透传二进制音频响应（支持 OpenAI TTS / read-aloud 等音频流）
        if (contentType.startsWith('audio/') || contentType.includes('application/octet-stream')) {
            const buffer = await response.arrayBuffer();
            return new NextResponse(buffer, {
                status: response.status,
                headers: {
                    'Content-Type': contentType,
                },
            });
        }

        // 尝试解析 JSON，失败则返回原始文本
        const text = await response.text();
        let data;
        try {
            data = JSON.parse(text);
        } catch {
            // 不是 JSON，返回原始文本
            data = { rawResponse: text };
        }

        return NextResponse.json(data, { status: response.status });
    } catch (error) {
        console.error('Proxy error:', error);
        return NextResponse.json(
            { error: `Proxy failed: ${String(error)}` },
            { status: 500 }
        );
    }
}
