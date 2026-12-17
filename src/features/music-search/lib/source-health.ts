import { radioMonitor } from '@shared/services/monitor-service';
import { SOURCE_NAMES } from './music-provider';

type Stage = 'search' | 'resolve' | 'play';
const labels = { search: '搜索有结果', resolve: '通过检查', play: '开始播放' };
const counters = new Map<string, { total: number; ok: number }>();
const failedUntil = new Map<string, number>();

// 按页面会话统计，不存地址、密钥或个人收听记录。主动取消不计入失败。
export function reportSource(source: string, stage: Stage, success: boolean, started: number) {
    const key = source + ':' + stage;
    const counts = counters.get(key) ?? { total: 0, ok: 0 };
    counts.total++;
    if (success) counts.ok++;
    counters.set(key, counts);
    if (stage !== 'search') {
        if (success) failedUntil.delete(source);
        else failedUntil.set(source, Date.now() + 60_000);
    }
    radioMonitor.log('DIRECTOR',
        [SOURCE_NAMES[source] ?? source, labels[stage], counts.ok + '/' + counts.total, (Date.now() - started) + 'ms'].join(' · '),
        success ? 'trace' : 'warn');
}

export function sourcePenalty(source: string): number {
    return Number((failedUntil.get(source) ?? 0) > Date.now());
}
