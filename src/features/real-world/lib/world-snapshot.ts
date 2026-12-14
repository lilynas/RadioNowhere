/**
 * World Snapshot - 组装实时世界快照（时钟 + 天气 + 跨台共享 TodayBulletin）
 * 压缩至 ~300 token 以内注入 WriterAgent
 */

import { StationConfig } from '@features/stations/lib/station-types';
import { getRealClockInfo, RealClockInfo } from './clock';
import { fetchRealWeather, RealWeatherInfo } from './weather';
import { fetchNewsroomItems, markNewsBroadcasted } from './news-client';
import { NewsItem } from './rss-parser';

export interface WorldSnapshot {
    clock: RealClockInfo;
    weather: RealWeatherInfo | null;
    bulletin: NewsItem[];
    /** 仅资讯台 / 脱口秀台预装的实时电讯稿 */
    breakingFeed: NewsItem[];
}

export async function buildWorldSnapshot(station: StationConfig): Promise<WorldSnapshot> {
    const clock = getRealClockInfo();
    const isNewsFocused = station.id === 'news' || station.id === 'talk';

    const [weather, newsResult] = await Promise.all([
        fetchRealWeather(),
        fetchNewsroomItems({
            category: 'all',
            limit: isNewsFocused ? 10 : 3,
            excludeBroadcasted: isNewsFocused,
            stationId: station.id,
        }),
    ]);

    const items = newsResult.items;
    const bulletin = items.slice(0, 3);
    const breakingFeed = isNewsFocused ? items.slice(0, 8) : [];

    // 资讯台预装的新闻直接记为已下发，防止下期反复复读同一批头条
    if (station.id === 'news' && breakingFeed.length > 0) {
        markNewsBroadcasted(breakingFeed.slice(0, 5).map(n => n.id), station.id);
    }

    return {
        clock,
        weather,
        bulletin,
        breakingFeed,
    };
}

/**
 * 格式化为紧凑的 Prompt 段落（<300 token）
 */
export function formatWorldSnapshotForPrompt(station: StationConfig, snapshot: WorldSnapshot): string {
    const { clock, weather, bulletin, breakingFeed } = snapshot;
    const lines: string[] = [
        '## 🌍 实时世界快照（严格基于以下现实信息，禁止编造假新闻）',
        `- 当前时间：${clock.dateStr} ${clock.timeStr}（${clock.weekdayMood}）`,
    ];

    if (clock.holiday) {
        lines.push(`- 今日节日/节气：${clock.holiday}（可自然提及）`);
    }

    if (weather) {
        const sunInfo = weather.sunrise && weather.sunset
            ? `，日出 ${weather.sunrise} / 日落 ${weather.sunset}`
            : '';
        lines.push(
            `- 窗外实时天气（${weather.city}）：${weather.condition}，${weather.temperatureC}°C（体感 ${weather.apparentTempC}°C，湿度 ${weather.humidity}%${sunInfo}）`
        );
    }

    if (station.id === 'news' && breakingFeed.length > 0) {
        lines.push('');
        lines.push('### 📡 编辑部刚送达的实时电讯稿（本期快报必须直接采用以下真实新闻）');
        breakingFeed.forEach((item, idx) => {
            const summaryPart = item.summary ? ` — ${item.summary.slice(0, 65)}` : '';
            lines.push(`${idx + 1}. [${item.source}/${item.category}] ${item.title}${summaryPart}`);
        });
    } else if (station.id === 'talk' && breakingFeed.length > 0) {
        lines.push('');
        lines.push('### 🔥 当日实时热点素材（可直接挑选 1-2 条展开吐槽或辩论）');
        breakingFeed.slice(0, 6).forEach((item, idx) => {
            lines.push(`${idx + 1}. [${item.source}] ${item.title}`);
        });
    } else if (bulletin.length > 0) {
        lines.push('');
        lines.push('### 📰 今日城市简报（音乐台 DJ 可顺口提一句，不必展开）');
        bulletin.forEach((item, idx) => {
            lines.push(`${idx + 1}. [${item.source}] ${item.title}`);
        });
    }

    return lines.join('\n');
}
