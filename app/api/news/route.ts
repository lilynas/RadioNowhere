import { NextRequest, NextResponse } from 'next/server';
import {
    deduplicateNews,
    NewsCategory,
    NewsItem,
    parseRssXml,
} from '@features/real-world/lib/rss-parser';

export const runtime = 'nodejs';

interface FeedSource {
    name: string;
    url: string;
    category: NewsCategory;
    limit: number;
}

// 经过实测在当前网络环境稳定直连 (HTTP 200) 的默认中文/科技/国际 RSS 源
const DEFAULT_FEEDS: FeedSource[] = [
    {
        name: '中新网滚动',
        url: 'https://www.chinanews.com.cn/rss/scroll-news.xml',
        category: 'general',
        limit: 12,
    },
    {
        name: '中新网财经',
        url: 'https://www.chinanews.com.cn/rss/finance.xml',
        category: 'finance',
        limit: 8,
    },
    {
        name: 'IT之家',
        url: 'https://www.ithome.com/rss/',
        category: 'tech',
        limit: 12,
    },
    {
        name: 'BBC中文',
        url: 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml',
        category: 'world',
        limit: 10,
    },
    {
        name: 'V2EX热议',
        url: 'https://www.v2ex.com/index.xml',
        category: 'hot',
        limit: 10,
    },
    {
        name: 'HackerNews',
        url: 'https://hnrss.org/frontpage',
        category: 'tech',
        limit: 8,
    },
];

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 分钟服务端缓存

let cachedNews: {
    fetchedAt: number;
    items: NewsItem[];
    sourcesOk: string[];
} | null = null;

async function fetchSingleFeed(feed: FeedSource): Promise<NewsItem[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
        const res = await fetch(feed.url, {
            headers: {
                'User-Agent': 'RadioNowhere-Newsroom/2.0 (Mozilla/5.0)',
                'Accept': 'application/rss+xml, application/xml, text/xml, application/json, */*',
            },
            signal: controller.signal,
            cache: 'no-store',
        });
        if (!res.ok) return [];

        const contentType = res.headers.get('content-type') || '';
        const text = await res.text();

        // 兼容 DailyHotApi 等 JSON 聚合格式 ({ data: [{ title, desc, url }] })
        if (contentType.includes('application/json') || text.trim().startsWith('{')) {
            try {
                const parsed = JSON.parse(text) as {
                    data?: Array<{ title?: string; desc?: string; url?: string; mobileUrl?: string }>;
                };
                if (Array.isArray(parsed.data)) {
                    const now = Date.now();
                    return parsed.data.slice(0, feed.limit).map((row, idx) => ({
                        id: `${feed.name}:${idx}:${(row.title || '').slice(0, 32)}`,
                        title: String(row.title || '').trim(),
                        summary: String(row.desc || '').trim().slice(0, 180),
                        link: String(row.url || row.mobileUrl || ''),
                        source: feed.name,
                        category: feed.category,
                        publishedAt: new Date(now - idx * 60_000).toISOString(),
                        timestamp: now - idx * 60_000,
                    })).filter(i => i.title.length >= 4);
                }
            } catch {
                // fallback to XML
            }
        }

        return parseRssXml(text, feed.name, feed.category, feed.limit);
    } catch {
        return [];
    } finally {
        clearTimeout(timer);
    }
}

async function refreshNewsCache(customUrl?: string): Promise<{
    fetchedAt: number;
    items: NewsItem[];
    sourcesOk: string[];
}> {
    const feeds: FeedSource[] = [...DEFAULT_FEEDS];
    if (customUrl && /^https?:\/\//i.test(customUrl.trim())) {
        feeds.unshift({
            name: '自定义源',
            url: customUrl.trim(),
            category: 'hot',
            limit: 15,
        });
    }

    const settled = await Promise.allSettled(feeds.map(f => fetchSingleFeed(f)));
    const allItems: NewsItem[] = [];
    const sourcesOk: string[] = [];

    settled.forEach((result, idx) => {
        if (result.status === 'fulfilled' && result.value.length > 0) {
            allItems.push(...result.value);
            sourcesOk.push(feeds[idx].name);
        }
    });

    const deduped = deduplicateNews(allItems);

    // 按来源轮询交错排序，避免单一高频源（如 V2EX）霸占前 8 条头条
    const bySource = new Map<string, NewsItem[]>();
    for (const item of deduped) {
        const list = bySource.get(item.source) || [];
        list.push(item);
        bySource.set(item.source, list);
    }
    const sourceQueues = Array.from(bySource.values());
    const interleaved: NewsItem[] = [];
    let added = true;
    while (added) {
        added = false;
        for (const queue of sourceQueues) {
            const next = queue.shift();
            if (next) {
                interleaved.push(next);
                added = true;
            }
        }
    }

    const snapshot = {
        fetchedAt: Date.now(),
        items: interleaved,
        sourcesOk,
    };

    if (!customUrl) {
        cachedNews = snapshot;
    }

    return snapshot;
}

/**
 * GET /api/news?category=all|general|finance|tech|world|hot&limit=15&refresh=0&customUrl=...
 */
export async function GET(request: NextRequest) {
    try {
        const { searchParams } = new URL(request.url);
        const category = (searchParams.get('category') || 'all').toLowerCase();
        const limit = Math.max(1, Math.min(Number(searchParams.get('limit')) || 15, 40));
        const forceRefresh = searchParams.get('refresh') === '1';
        const customUrl = searchParams.get('customUrl') || process.env.CUSTOM_NEWS_ENDPOINT || undefined;

        const isCacheValid = Boolean(
            !customUrl &&
            !forceRefresh &&
            cachedNews &&
            Date.now() - cachedNews.fetchedAt < CACHE_TTL_MS &&
            cachedNews.items.length > 0
        );

        const data = isCacheValid && cachedNews
            ? cachedNews
            : await refreshNewsCache(customUrl);

        const filtered = category === 'all'
            ? data.items
            : data.items.filter(item => item.category === category);

        return NextResponse.json({
            success: true,
            fetchedAt: new Date(data.fetchedAt).toISOString(),
            sources: data.sourcesOk,
            total: filtered.length,
            items: filtered.slice(0, limit),
        });
    } catch (error) {
        return NextResponse.json(
            { success: false, error: `Newsroom failed: ${String(error)}`, items: [] },
            { status: 500 }
        );
    }
}
