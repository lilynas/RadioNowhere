/**
 * Real Weather Service - 免费免 Key 的 Open-Meteo 实时天气与日出日落
 * 60 分钟本地缓存，未配置城市或请求失败时静默返回 null
 */

import { getSettings } from '@shared/services/storage-service/settings';

export interface RealWeatherInfo {
    city: string;
    temperatureC: number;
    apparentTempC: number;
    humidity: number;
    condition: string;
    isRainy: boolean;
    sunrise?: string;
    sunset?: string;
    fetchedAt: number;
}

const WEATHER_CACHE_TTL_MS = 60 * 60 * 1000; // 60 分钟
let cachedWeather: { cityKey: string; data: RealWeatherInfo } | null = null;

function mapWmoCodeToZh(code: number): { condition: string; isRainy: boolean } {
    if (code === 0) return { condition: '晴朗', isRainy: false };
    if (code <= 3) return { condition: '多云', isRainy: false };
    if (code === 45 || code === 48) return { condition: '有雾', isRainy: false };
    if (code >= 51 && code <= 57) return { condition: '毛毛雨', isRainy: true };
    if (code >= 61 && code <= 67) return { condition: '降雨', isRainy: true };
    if (code >= 71 && code <= 77) return { condition: '降雪', isRainy: false };
    if (code >= 80 && code <= 82) return { condition: '阵雨', isRainy: true };
    if (code >= 95) return { condition: '雷阵雨', isRainy: true };
    return { condition: '阴天', isRainy: false };
}

function formatIsoTimeHHMM(iso?: string): string | undefined {
    if (!iso || !iso.includes('T')) return undefined;
    return iso.split('T')[1]?.slice(0, 5);
}

export async function fetchRealWeather(cityOverride?: string): Promise<RealWeatherInfo | null> {
    const city = (cityOverride ?? getSettings().weatherCity ?? '').trim();
    if (!city) return null;

    const cityKey = city.toLowerCase();
    if (
        cachedWeather &&
        cachedWeather.cityKey === cityKey &&
        Date.now() - cachedWeather.data.fetchedAt < WEATHER_CACHE_TTL_MS
    ) {
        return cachedWeather.data;
    }

    try {
        // 1. Open-Meteo Geocoding
        const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`;
        const geoRes = await fetch(geoUrl);
        if (!geoRes.ok) return null;
        const geoData = (await geoRes.json()) as {
            results?: Array<{ name: string; latitude: number; longitude: number }>;
        };
        const loc = geoData.results?.[0];
        if (!loc) return null;

        // 2. Open-Meteo Current Weather + Sunrise/Sunset
        const wxUrl =
            `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}` +
            `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code` +
            `&daily=sunrise,sunset&timezone=auto&forecast_days=1`;
        const wxRes = await fetch(wxUrl);
        if (!wxRes.ok) return null;

        const wxData = (await wxRes.json()) as {
            current?: {
                temperature_2m?: number;
                apparent_temperature?: number;
                relative_humidity_2m?: number;
                weather_code?: number;
            };
            daily?: {
                sunrise?: string[];
                sunset?: string[];
            };
        };

        if (!wxData.current) return null;

        const { condition, isRainy } = mapWmoCodeToZh(wxData.current.weather_code ?? 0);
        const info: RealWeatherInfo = {
            city: loc.name || city,
            temperatureC: Math.round(wxData.current.temperature_2m ?? 20),
            apparentTempC: Math.round(wxData.current.apparent_temperature ?? wxData.current.temperature_2m ?? 20),
            humidity: Math.round(wxData.current.relative_humidity_2m ?? 50),
            condition,
            isRainy,
            sunrise: formatIsoTimeHHMM(wxData.daily?.sunrise?.[0]),
            sunset: formatIsoTimeHHMM(wxData.daily?.sunset?.[0]),
            fetchedAt: Date.now(),
        };

        cachedWeather = { cityKey, data: info };
        return info;
    } catch {
        return null;
    }
}
