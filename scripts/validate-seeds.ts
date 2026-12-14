/**
 * 种子艺人池批量校验脚本
 * 用法: npx tsx scripts/validate-seeds.ts jazz
 *
 * 判定标准：
 * - 对每位艺人调用 GD 音乐台 search API (count=10)
 * - 至少有 3 首结果的 artist[] 包含该艺人名（归一化后比较）才视为通过
 * - 限速 6.5 秒/次（满足 GD 音乐台 50 次/5 分钟限流）
 * - 未通过的写入 src/features/stations/data/seeds/_rejected/<station>.json
 * - 门槛检查：保留艺人 >= 40 位，且每个子流派桶 >= 4 位
 */

import fs from 'node:fs';
import path from 'node:path';

interface SeedFile {
    stationId: string;
    seedBuckets: Record<string, string[]>;
}

interface SearchTrack {
    name: string;
    artist: string[];
}

const API_BASE = 'https://music-api.gdstudio.xyz/api.php';
const RATE_LIMIT_MS = 6500;
const MIN_MATCHING_TRACKS = 3;
const MIN_TOTAL_ARTISTS = 40;
const MIN_PER_BUCKET = 4;

function normalize(str: string): string {
    return str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

async function checkArtist(artist: string): Promise<{ ok: boolean; matches: number }> {
    const url = `${API_BASE}?types=search&source=netease&name=${encodeURIComponent(artist)}&count=10&pages=1`;
    const res = await fetch(url);
    if (!res.ok) {
        return { ok: false, matches: 0 };
    }
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) {
        return { ok: false, matches: 0 };
    }

    const target = normalize(artist);
    let matches = 0;
    for (const track of data as SearchTrack[]) {
        const artists = Array.isArray(track.artist) ? track.artist : [];
        const hit = artists.some(a => {
            const norm = normalize(String(a));
            return norm.includes(target) || target.includes(norm);
        });
        if (hit) matches++;
    }

    return { ok: matches >= MIN_MATCHING_TRACKS, matches };
}

function sleep(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
}

async function main() {
    const stationId = process.argv[2];
    if (!stationId) {
        console.error('Usage: npx tsx scripts/validate-seeds.ts <stationId>');
        process.exit(1);
    }

    const seedPath = path.resolve(process.cwd(), `src/features/stations/data/seeds/${stationId}.json`);
    if (!fs.existsSync(seedPath)) {
        console.error(`Seed file not found: ${seedPath}`);
        process.exit(1);
    }

    const seedData = JSON.parse(fs.readFileSync(seedPath, 'utf-8')) as SeedFile;
    const validBuckets: Record<string, string[]> = {};
    const rejected: Array<{ bucket: string; artist: string; matches: number }> = [];
    let totalValid = 0;

    for (const [bucket, artists] of Object.entries(seedData.seedBuckets)) {
        validBuckets[bucket] = [];
        console.log(`\n=== Checking bucket: ${bucket} (${artists.length} artists) ===`);

        for (const artist of artists) {
            try {
                const { ok, matches } = await checkArtist(artist);
                if (ok) {
                    validBuckets[bucket].push(artist);
                    totalValid++;
                    console.log(`  ✓ ${artist} (${matches} tracks)`);
                } else {
                    rejected.push({ bucket, artist, matches });
                    console.log(`  ✗ ${artist} (only ${matches} tracks)`);
                }
            } catch (err) {
                rejected.push({ bucket, artist, matches: 0 });
                console.log(`  ✗ ${artist} (error: ${err})`);
            }
            await sleep(RATE_LIMIT_MS);
        }
    }

    // 写回清洗后的种子文件与淘汰清单
    fs.writeFileSync(
        seedPath,
        JSON.stringify({ stationId: seedData.stationId, seedBuckets: validBuckets }, null, 2) + '\n',
        'utf-8'
    );

    const rejectedDir = path.resolve(process.cwd(), 'src/features/stations/data/seeds/_rejected');
    fs.mkdirSync(rejectedDir, { recursive: true });
    fs.writeFileSync(
        path.join(rejectedDir, `${stationId}.json`),
        JSON.stringify({ stationId, checkedAt: new Date().toISOString(), rejected }, null, 2) + '\n',
        'utf-8'
    );

    console.log(`\nSummary for ${stationId}: ${totalValid} valid, ${rejected.length} rejected.`);

    const underfilledBuckets = Object.entries(validBuckets)
        .filter(([, list]) => list.length < MIN_PER_BUCKET)
        .map(([name, list]) => `${name}(${list.length})`);

    if (totalValid < MIN_TOTAL_ARTISTS || underfilledBuckets.length > 0) {
        console.error(
            `Threshold NOT met! totalValid=${totalValid} (need >=${MIN_TOTAL_ARTISTS}), ` +
            `underfilledBuckets=${underfilledBuckets.join(', ') || 'none'}`
        );
        process.exit(1);
    }

    console.log('✓ All seed thresholds passed!');
}

void main();
