// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import {
    parseRssXml,
    deduplicateNews,
    decodeHtmlEntities,
    NewsItem,
} from '../rss-parser';
import { getHolidayLabel, getWeekdayMood } from '../clock';
import { filterUnbroadcastedNews, markNewsBroadcasted } from '../news-client';

describe('real-world rss-parser & newsroom dedupe', () => {
    it('parses RSS 2.0 XML with CDATA and HTML entities', () => {
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title><![CDATA[OpenAI &amp; Apple 联合发布新芯片]]></title>
    <description><![CDATA[<p>这是<b>详细</b>摘要内容 &quot;测试&quot;</p>]]></description>
    <link>https://example.com/1</link>
    <pubDate>Mon, 14 Dec 2026 12:00:00 GMT</pubDate>
  </item>
</channel></rss>`;

        const items = parseRssXml(xml, 'IT之家', 'tech');
        expect(items).toHaveLength(1);
        expect(items[0].title).toBe('OpenAI & Apple 联合发布新芯片');
        expect(items[0].summary).toBe('这是 详细 摘要内容 "测试"');
        expect(items[0].link).toBe('https://example.com/1');
        expect(items[0].source).toBe('IT之家');
        expect(items[0].category).toBe('tech');
    });

    it('parses Atom <entry> XML feeds', () => {
        const atom = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>V2EX 讨论：今年最值得买的外设</title>
    <link rel="alternate" href="https://v2ex.com/t/123"/>
    <updated>2026-12-14T14:00:00Z</updated>
    <content>大家来聊聊今年买过最值的键盘</content>
  </entry>
</feed>`;
        const items = parseRssXml(atom, 'V2EX热议', 'hot');
        expect(items).toHaveLength(1);
        expect(items[0].link).toBe('https://v2ex.com/t/123');
        expect(items[0].title).toContain('V2EX 讨论');
    });

    it('deduplicates identical or near-identical headlines across sources', () => {
        const base: NewsItem[] = [
            {
                id: 'a:1',
                title: '【快讯】央行今日宣布下调存款准备金率0.5个百分点',
                summary: '',
                link: '',
                source: 'A',
                category: 'finance',
                publishedAt: '2026-12-14T10:00:00Z',
                timestamp: 1000,
            },
            {
                id: 'b:1',
                title: '央行今日宣布下调存款准备金率0.5个百分点！',
                summary: '',
                link: '',
                source: 'B',
                category: 'general',
                publishedAt: '2026-12-14T11:00:00Z',
                timestamp: 2000,
            },
            {
                id: 'c:2',
                title: '另一条完全不同的科技新闻标题',
                summary: '',
                link: '',
                source: 'C',
                category: 'tech',
                publishedAt: '2026-12-14T09:00:00Z',
                timestamp: 500,
            },
        ];

        const deduped = deduplicateNews(base);
        expect(deduped).toHaveLength(2);
        // 保留时间戳最新的 B
        expect(deduped[0].source).toBe('B');
    });

    it('decodes numeric and named HTML entities', () => {
        expect(decodeHtmlEntities('A &amp; B &#39;C&#39; &#x4E2D;')).toBe("A & B 'C' 中");
    });
});

describe('real-world clock & broadcasted news tracking', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('detects holidays and weekday moods accurately', () => {
        expect(getHolidayLabel(new Date('2026-10-01T10:00:00'))).toBe('国庆节');
        expect(getHolidayLabel(new Date('2026-02-17T10:00:00'))).toBe('春节');
        expect(getWeekdayMood(5, 18)).toContain('TGIF');
        expect(getWeekdayMood(1, 9)).toContain('周一');
    });

    it('filters already-broadcasted news per station', () => {
        const items: NewsItem[] = [
            { id: 'n1', title: '新闻1', summary: '', link: '', source: 'S', category: 'general', publishedAt: '', timestamp: 1 },
            { id: 'n2', title: '新闻2', summary: '', link: '', source: 'S', category: 'general', publishedAt: '', timestamp: 2 },
        ];

        markNewsBroadcasted(['n1'], 'news');
        expect(filterUnbroadcastedNews(items, 'news').map(i => i.id)).toEqual(['n2']);
        // 另一电台不受影响
        expect(filterUnbroadcastedNews(items, 'talk').map(i => i.id)).toEqual(['n1', 'n2']);
    });
});
