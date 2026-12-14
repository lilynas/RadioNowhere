/**
 * Lightweight RSS 2.0 & Atom XML Parser + Title Deduplication
 * 零外部依赖，运行于 Next.js Node.js Runtime
 */

export type NewsCategory = 'general' | 'finance' | 'tech' | 'world' | 'hot';

export interface NewsItem {
    id: string;
    title: string;
    summary: string;
    link: string;
    source: string;
    category: NewsCategory;
    publishedAt: string;
    timestamp: number;
}

const ENTITY_MAP: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' ',
};

export function decodeHtmlEntities(input: string): string {
    return input
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, match => ENTITY_MAP[match] ?? match);
}

export function stripHtml(input: string): string {
    return decodeHtmlEntities(
        input
            .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
    );
}

function extractTag(block: string, tagNames: string[]): string {
    for (const tag of tagNames) {
        const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
        const m = block.match(re);
        if (m && m[1]) {
            return stripHtml(m[1]);
        }
    }
    return '';
}

function extractAtomLink(block: string): string {
    const attrMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
    if (attrMatch && attrMatch[1]) return decodeHtmlEntities(attrMatch[1].trim());
    return extractTag(block, ['link', 'guid', 'id']);
}

export function normalizeNewsTitle(title: string): string {
    return title
        .toLowerCase()
        .replace(/【[^】]*】/g, '')
        .replace(/\[[^\]]*\]/g, '')
        .replace(/[^\p{L}\p{N}]/gu, '')
        .trim();
}

function buildItemId(title: string, source: string): string {
    const norm = normalizeNewsTitle(title).slice(0, 48);
    return `${source}:${norm}`;
}

/**
 * 解析标准 RSS 2.0 (<item>) 或 Atom (<entry>) XML
 */
export function parseRssXml(
    xml: string,
    source: string,
    category: NewsCategory,
    limit: number = 15
): NewsItem[] {
    const items: NewsItem[] = [];
    const blocks = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) || [];

    for (const block of blocks) {
        if (items.length >= limit) break;

        const title = extractTag(block, ['title']);
        if (!title || title.length < 4) continue;

        const rawSummary = extractTag(block, ['description', 'summary', 'content:encoded', 'content']);
        const summary = rawSummary.slice(0, 180);
        const link = extractAtomLink(block);
        const dateStr = extractTag(block, ['pubDate', 'published', 'updated', 'dc:date']);
        const parsedTs = dateStr ? Date.parse(dateStr) : NaN;
        const timestamp = Number.isFinite(parsedTs) ? parsedTs : Date.now();

        items.push({
            id: buildItemId(title, source),
            title,
            summary,
            link,
            source,
            category,
            publishedAt: new Date(timestamp).toISOString(),
            timestamp,
        });
    }

    return items;
}

/**
 * 按归一化标题去重，保留最新的一条
 */
export function deduplicateNews(items: NewsItem[]): NewsItem[] {
    const sorted = [...items].sort((a, b) => b.timestamp - a.timestamp);
    const seen = new Set<string>();
    const result: NewsItem[] = [];

    for (const item of sorted) {
        const key = normalizeNewsTitle(item.title);
        if (!key || seen.has(key)) continue;
        // 若已有高度相似前缀（前 16 个字符相同），也视为同一事件的不同媒体转述
        const prefix = key.slice(0, 16);
        if (prefix.length >= 12 && seen.has(`p:${prefix}`)) continue;

        seen.add(key);
        if (prefix.length >= 12) seen.add(`p:${prefix}`);
        result.push(item);
    }

    return result;
}
