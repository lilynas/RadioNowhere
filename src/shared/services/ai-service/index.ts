import { getSettings, isConfigured, ApiType, IApiSettings } from "@shared/services/storage-service/settings";
import { radioMonitor } from "@shared/services/monitor-service";

// ================== Types ==================

export interface ChatMessage {
    role: "system" | "user" | "assistant";
    content: string;
}

export interface ChatCompletionOptions {
    messages: ChatMessage[];
    temperature?: number;
    maxOutputTokens?: number;
    signal?: AbortSignal;
    /** 强制走 /api/proxy（例如长对话多轮 ReAct） */
    forceProxy?: boolean;
}

export interface BuiltProviderRequest {
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
    apiType: ApiType;
}

// ================== Helper Functions ==================

/**
 * 规范化 API endpoint
 */
export function normalizeEndpoint(endpoint: string, apiType: ApiType): string {
    let url = (endpoint || '').trim().replace(/\/$/, '');

    if (apiType === 'openai') {
        if (url && !url.endsWith('/v1')) {
            url = `${url}/v1`;
        }
    } else if (apiType === 'gemini') {
        if (!url) url = 'https://generativelanguage.googleapis.com';
        if (!url.endsWith('/v1') && !url.endsWith('/v1beta')) {
            url = `${url}/v1beta`;
        }
    } else if (apiType === 'vertexai') {
        return '';
    }

    return url;
}

/**
 * 构建 Vertex AI URL
 */
export function buildVertexUrl(project: string, location: string, model: string, task: string): string {
    const modelFull = model.includes('/') ? model : `models/${model}`;
    const taskMethod = task.startsWith(':') ? task : `:${task}`;
    return `https://${location}-aiplatform.googleapis.com/v1/projects/${project}/locations/${location}/publishers/google/${modelFull}${taskMethod}`;
}

/**
 * 统一构建 OpenAI / Gemini / Vertex AI 请求（消除全库重复 4 处的分支逻辑）
 * 对 Gemini/Vertex AI 自动提取 system 消息至 systemInstruction，避免连续两个 user 角色
 */
export function buildChatRequest(
    settings: Pick<IApiSettings, 'apiType' | 'endpoint' | 'apiKey' | 'modelName' | 'gcpProject' | 'gcpLocation'>,
    options: Pick<ChatCompletionOptions, 'messages' | 'temperature' | 'maxOutputTokens'>
): BuiltProviderRequest {
    const temperature = options.temperature ?? 0.7;
    const maxOutputTokens = options.maxOutputTokens ?? 2048;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    if (settings.apiType === 'openai') {
        const baseUrl = normalizeEndpoint(settings.endpoint, 'openai');
        headers['Authorization'] = `Bearer ${settings.apiKey}`;
        return {
            url: `${baseUrl}/chat/completions`,
            headers,
            body: {
                model: settings.modelName,
                messages: options.messages.map(m => ({ role: m.role, content: m.content })),
                temperature,
                max_tokens: maxOutputTokens,
            },
            apiType: 'openai',
        };
    }

    // Gemini & Vertex AI 共用 contents + systemInstruction 结构
    const systemTexts = options.messages
        .filter(m => m.role === 'system')
        .map(m => m.content)
        .filter(Boolean);
    const nonSystem = options.messages.filter(m => m.role !== 'system');
    const contents = (nonSystem.length > 0 ? nonSystem : [{ role: 'user' as const, content: '请开始。' }])
        .map(m => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
        }));

    const body: Record<string, unknown> = {
        contents,
        generationConfig: { temperature, maxOutputTokens },
    };
    if (systemTexts.length > 0) {
        body.systemInstruction = {
            parts: [{ text: systemTexts.join('\n\n') }],
        };
    }

    if (settings.apiType === 'vertexai') {
        const isGcpApiKey = settings.apiKey.startsWith('AIza');
        let url = buildVertexUrl(
            settings.gcpProject,
            settings.gcpLocation,
            settings.modelName,
            'generateContent'
        );
        if (isGcpApiKey) {
            url += `?key=${settings.apiKey}`;
        } else {
            headers['Authorization'] = `Bearer ${settings.apiKey}`;
        }
        return { url, headers, body, apiType: 'vertexai' };
    }

    const baseUrl = normalizeEndpoint(settings.endpoint || 'https://generativelanguage.googleapis.com', 'gemini');
    headers['x-goog-api-key'] = settings.apiKey;
    return {
        url: `${baseUrl}/models/${settings.modelName}:generateContent`,
        headers,
        body,
        apiType: 'gemini',
    };
}

/**
 * 解析统一聊天响应文本
 */
export function extractChatText(data: unknown, apiType: ApiType): string | null {
    const obj = data as {
        choices?: Array<{ message?: { content?: string } }>;
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    if (apiType === 'openai') {
        return obj?.choices?.[0]?.message?.content ?? null;
    }
    return obj?.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
}

/**
 * 解析 URL 获取服务类型
 */
function getServiceFromUrl(url: string): 'AI' | 'TTS' | 'Music' | 'Lyrics' | 'Proxy' {
    const lowerUrl = url.toLowerCase();
    if (lowerUrl.includes('generatecontent') || lowerUrl.includes('chat/completions')) {
        if (lowerUrl.includes('tts') || lowerUrl.includes('speech')) return 'TTS';
        return 'AI';
    }
    if (
        lowerUrl.includes('/audio/speech') ||
        lowerUrl.includes('/api/synthesis') ||
        lowerUrl.includes('/v1/tts') ||
        lowerUrl.includes('tts.speech.microsoft.com') ||
        lowerUrl.includes('/cognitiveservices/v1') ||
        lowerUrl.includes('texttospeech.googleapis.com') ||
        lowerUrl.includes('text:synthesize')
    ) {
        return 'TTS';
    }
    if (lowerUrl.includes('music-api') || lowerUrl.includes('gdstudio')) {
        if (lowerUrl.includes('lyric')) return 'Lyrics';
        return 'Music';
    }
    return 'Proxy';
}

function getActionFromUrl(url: string): string {
    if (url.includes('generateContent') || url.includes('chat/completions')) return 'Generate Content';
    if (
        url.includes('/audio/speech') ||
        url.includes('/api/synthesis') ||
        url.includes('/v1/tts') ||
        url.includes('/cognitiveservices/v1') ||
        url.includes('text:synthesize')
    ) return 'Synthesize Speech';
    if (url.includes('search')) return 'Search Music';
    if (url.includes('types=url')) return 'Get Music URL';
    if (url.includes('types=lyric')) return 'Fetch Lyrics';
    if (url.includes('models')) return 'Fetch Models';
    return 'API Request';
}

/**
 * 发送 API 请求（直接调用，如失败则尝试代理）
 */
export async function apiFetch(
    url: string,
    options: { method: string; headers: Record<string, string>; body?: unknown; signal?: AbortSignal }
): Promise<Response> {
    const fetchOptions: RequestInit = {
        method: options.method,
        headers: options.headers,
        signal: options.signal,
    };

    if (options.body !== undefined && options.body !== null && options.method !== 'GET') {
        fetchOptions.body = typeof options.body === 'string'
            ? options.body
            : JSON.stringify(options.body);
    }

    const service = getServiceFromUrl(url);
    const action = getActionFromUrl(url);
    const callId = radioMonitor.startApiCall(service, action);

    try {
        const response = await fetch(url, fetchOptions);
        radioMonitor.endApiCall(callId, response.ok, response.ok ? undefined : `${response.status}`);
        return response;
    } catch (directError) {
        if (options.signal?.aborted) {
            radioMonitor.endApiCall(callId, false, 'aborted');
            throw directError;
        }

        try {
            const response = await fetch('/api/proxy', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    url,
                    method: options.method,
                    headers: options.headers,
                    body: options.body
                }),
                signal: options.signal,
            });
            radioMonitor.endApiCall(callId, response.ok, 'via proxy');
            return response;
        } catch {
            radioMonitor.endApiCall(callId, false, 'failed');
            throw directError;
        }
    }
}

// ================== Unified AI Call Helpers ==================

export interface GenerativeAIOptions {
    prompt: string;
    temperature?: number;
    maxOutputTokens?: number;
    signal?: AbortSignal;
}

/**
 * 统一多轮聊天调用（供 WriterAgent ReAct 与 callGenerativeAI 复用）
 */
export async function callChatCompletion(options: ChatCompletionOptions): Promise<string> {
    const settings = getSettings();
    const built = buildChatRequest(settings, options);

    const response = options.forceProxy
        ? await fetch('/api/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                url: built.url,
                method: 'POST',
                headers: built.headers,
                body: built.body,
            }),
            signal: options.signal,
        })
        : await apiFetch(built.url, {
            method: 'POST',
            headers: built.headers,
            body: built.body,
            signal: options.signal,
        });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error ${response.status}: ${errorText.slice(0, 150)}`);
    }

    const data = await response.json();
    return extractChatText(data, built.apiType) || '';
}

/**
 * 单轮文本生成便捷接口
 */
export async function callGenerativeAI(options: GenerativeAIOptions): Promise<string | null> {
    try {
        const text = await callChatCompletion({
            messages: [{ role: 'user', content: options.prompt }],
            temperature: options.temperature ?? 0.7,
            maxOutputTokens: options.maxOutputTokens ?? 2048,
            signal: options.signal,
        });
        return text || null;
    } catch (error) {
        console.error('callGenerativeAI error:', error);
        return null;
    }
}

/**
 * Test API connection
 */
export async function testConnection(): Promise<{ success: boolean; message: string }> {
    if (!isConfigured()) {
        return { success: false, message: "API not configured" };
    }

    const settings = getSettings();
    const built = buildChatRequest(settings, {
        messages: [{ role: 'user', content: 'Hi' }],
        maxOutputTokens: 5,
    });

    try {
        const response = await apiFetch(built.url, {
            method: 'POST',
            headers: built.headers,
            body: built.body,
        });

        if (response.ok) {
            const label = built.apiType === 'vertexai'
                ? 'Vertex AI'
                : built.apiType === 'gemini'
                    ? 'Gemini'
                    : 'OpenAI';
            return { success: true, message: `✅ ${label} connection successful!` };
        }

        const errorText = await response.text();
        return { success: false, message: `Error: ${response.status} - ${errorText.slice(0, 100)}` };
    } catch (error) {
        return { success: false, message: `Connection failed: ${error}` };
    }
}

/**
 * Fetch available models from the API
 */
export async function fetchModels(endpoint: string, apiKey: string, apiType: ApiType): Promise<string[]> {
    if (!endpoint || !apiKey) {
        return [];
    }

    const baseUrl = normalizeEndpoint(endpoint, apiType);
    if (!baseUrl) return [];

    try {
        const headers: Record<string, string> = apiType === 'gemini'
            ? { "x-goog-api-key": apiKey }
            : { "Authorization": `Bearer ${apiKey}` };

        const response = await apiFetch(`${baseUrl}/models`, {
            method: "GET",
            headers,
        });

        if (!response.ok) {
            console.error("Failed to fetch models:", response.status);
            return [];
        }

        const data = await response.json();

        if (data.data && Array.isArray(data.data)) {
            return data.data
                .map((model: { id: string }) => model.id)
                .sort((a: string, b: string) => a.localeCompare(b));
        }

        if (data.models && Array.isArray(data.models)) {
            return data.models
                .map((model: { name: string }) => model.name.replace('models/', ''))
                .sort((a: string, b: string) => a.localeCompare(b));
        }

        return [];
    } catch (error) {
        console.error("Error fetching models:", error);
        return [];
    }
}
