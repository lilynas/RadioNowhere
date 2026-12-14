import { describe, it, expect } from 'vitest';
import { buildChatRequest, extractChatText } from '../index';

describe('ai-service unified provider adapter', () => {
    it('builds OpenAI chat completion request cleanly', () => {
        const built = buildChatRequest(
            {
                apiType: 'openai',
                endpoint: 'https://api.openai.com',
                apiKey: 'sk-test',
                modelName: 'gpt-4o',
                gcpProject: '',
                gcpLocation: '',
            },
            {
                messages: [
                    { role: 'system', content: 'You are a DJ.' },
                    { role: 'user', content: 'Start show' },
                ],
                temperature: 0.5,
                maxOutputTokens: 1024,
            }
        );

        expect(built.url).toBe('https://api.openai.com/v1/chat/completions');
        expect(built.headers['Authorization']).toBe('Bearer sk-test');
        expect(built.body.model).toBe('gpt-4o');
        expect(built.body.max_tokens).toBe(1024);
        expect(extractChatText({ choices: [{ message: { content: 'hello' } }] }, 'openai')).toBe('hello');
    });

    it('separates systemInstruction for Gemini instead of sending two user messages', () => {
        const built = buildChatRequest(
            {
                apiType: 'gemini',
                endpoint: 'https://generativelanguage.googleapis.com',
                apiKey: 'AIzaTestKey',
                modelName: 'gemini-2.5-flash',
                gcpProject: '',
                gcpLocation: '',
            },
            {
                messages: [
                    { role: 'system', content: 'System persona' },
                    { role: 'user', content: 'Hello' },
                    { role: 'assistant', content: 'Hi' },
                ],
            }
        );

        expect(built.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
        expect(built.headers['x-goog-api-key']).toBe('AIzaTestKey');
        expect(built.body.systemInstruction).toEqual({ parts: [{ text: 'System persona' }] });
        const contents = built.body.contents as Array<{ role: string }>;
        expect(contents.map(c => c.role)).toEqual(['user', 'model']);
        expect(extractChatText({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }, 'gemini')).toBe('ok');
    });

    it('builds Vertex AI request with Bearer token or ?key= based on API key format', () => {
        const withBearer = buildChatRequest(
            {
                apiType: 'vertexai',
                endpoint: '',
                apiKey: 'ya29.oauth-token',
                modelName: 'gemini-2.5-flash',
                gcpProject: 'my-proj',
                gcpLocation: 'us-central1',
            },
            { messages: [{ role: 'user', content: 'Hi' }] }
        );
        expect(withBearer.url).toBe(
            'https://us-central1-aiplatform.googleapis.com/v1/projects/my-proj/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent'
        );
        expect(withBearer.headers['Authorization']).toBe('Bearer ya29.oauth-token');

        const withApiKey = buildChatRequest(
            {
                apiType: 'vertexai',
                endpoint: '',
                apiKey: 'AIzaVertexKey',
                modelName: 'gemini-2.5-flash',
                gcpProject: 'my-proj',
                gcpLocation: 'us-central1',
            },
            { messages: [{ role: 'user', content: 'Hi' }] }
        );
        expect(withApiKey.url).toContain('?key=AIzaVertexKey');
        expect(withApiKey.headers['Authorization']).toBeUndefined();
    });
});
