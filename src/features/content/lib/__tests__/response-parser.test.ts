import { describe, it, expect } from 'vitest';
import { parseResponse, parseJsonWithFixes } from '../response-parser';

describe('response-parser', () => {
    it('parses timeline wrapped in markdown code block', () => {
        const raw = `Here is your show:
\`\`\`json
{
  "id": "show-1",
  "title": "Jazz Night",
  "estimatedDuration": 180,
  "blocks": [
    {
      "type": "talk",
      "id": "talk-1",
      "scripts": [{ "speaker": "host1", "text": "Welcome!" }]
    }
  ]
}
\`\`\``;
        const parsed = parseResponse(raw);
        expect(parsed.id).toBe('show-1');
        expect(parsed.title).toBe('Jazz Night');
        expect(parsed.blocks).toHaveLength(1);
    });

    it('fixes trailing commas in JSON', () => {
        const broken = '{"a": 1, "b": [1, 2,],}';
        const parsed = parseJsonWithFixes(broken) as { a: number; b: number[] };
        expect(parsed.a).toBe(1);
        expect(parsed.b).toEqual([1, 2]);
    });

    it('extracts timeline from submit_show tool call format', () => {
        const inner = JSON.stringify({
            id: 'show-2',
            title: 'Late Night',
            estimatedDuration: 120,
            blocks: [
                {
                    type: 'music',
                    id: 'music-1',
                    action: 'play',
                    search: 'Autumn Leaves',
                    artist: 'Bill Evans',
                }
            ]
        });
        const wrapped = JSON.stringify({
            tool: 'submit_show',
            args: { timeline_json: inner }
        });
        const parsed = parseResponse(wrapped);
        expect(parsed.id).toBe('show-2');
        expect(parsed.blocks[0].type).toBe('music');
    });

    it('throws on completely invalid response with no braces', () => {
        expect(() => parseResponse('No JSON here at all')).toThrow();
    });
});
