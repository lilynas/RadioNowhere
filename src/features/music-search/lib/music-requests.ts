import { LruCache } from '@shared/utils/lru-cache';

type WindowLimit = readonly [max: number, ms: number];

/** 同一服务商的所有接口共用滑动窗口。取到许可才发请求，排队也受节目截止时间约束。 */
export class RequestBudget {
    private starts: number[] = [];
    private blockedUntil = 0;
    private readonly horizon: number;

    constructor(private limits: readonly WindowLimit[]) {
        this.horizon = Math.max(...limits.map(([, ms]) => ms));
    }

    cooldown(ms: number) {
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms);
    }

    async take(signal: AbortSignal, waitMs: number): Promise<boolean> {
        const deadline = Date.now() + waitMs;
        while (!signal.aborted) {
            const now = Date.now();
            this.starts = this.starts.filter(t => now - t < this.horizon);
            let next = this.blockedUntil;
            for (const [max, windowMs] of this.limits) {
                if (this.starts.length >= max) {
                    next = Math.max(next, this.starts[this.starts.length - max] + windowMs);
                }
            }
            if (next <= now) {
                this.starts.push(now);
                return true;
            }
            if (next > deadline) return false;
            await new Promise<void>(resolve => {
                const timer = setTimeout(done, next - now);
                function done() {
                    clearTimeout(timer);
                    signal.removeEventListener('abort', done);
                    resolve();
                }
                signal.addEventListener('abort', done, { once: true });
            });
        }
        return false;
    }
}

interface RequestOptions {
    signal?: AbortSignal;
    waitMs?: number;
    timeoutMs?: number;
    ttl?: number;
    refresh?: boolean;
}

interface Pending {
    controller: AbortController;
    callers: number;
    result: Promise<unknown>;
}

/** 只缓存成功结果。不同调用方各自取消，最后一位离开时才中止共享请求。 */
export class MusicRequests {
    private readonly cache = new LruCache<string, { data: unknown; until: number }>(120);
    private readonly pending = new Map<string, Pending>();

    constructor(private budget: RequestBudget) {}

    async get<T>(url: string, parse: (raw: unknown) => T | null, options: RequestOptions = {}): Promise<T | null> {
        const { signal, refresh, ttl = 0 } = options;
        if (signal?.aborted) return null;
        if (refresh) this.cache.delete(url);
        const cached = this.cache.get(url);
        if (cached && cached.until > Date.now()) return cached.data as T;
        let entry = this.pending.get(url);
        if (!entry || entry.controller.signal.aborted) {
            const controller = new AbortController();
            const result = this.request(url, controller.signal, options).then(raw => {
                if (controller.signal.aborted || raw == null) return null;
                const data = parse(raw);
                if (ttl && data != null) this.cache.set(url, { data, until: Date.now() + ttl });
                return data;
            }).catch(() => null).finally(() => {
                if (this.pending.get(url)?.controller === controller) this.pending.delete(url);
            });
            entry = { controller, callers: 0, result };
            this.pending.set(url, entry);
        }
        const shared = entry;
        shared.callers++;
        return new Promise<T | null>(resolve => {
            const cancel = () => {
                if (--shared.callers === 0) shared.controller.abort();
                resolve(null);
            };
            signal?.addEventListener('abort', cancel, { once: true });
            shared.result.then(data => {
                signal?.removeEventListener('abort', cancel);
                resolve(data as T | null);
            });
        });
    }

    private async request(url: string, signal: AbortSignal, options: RequestOptions) {
        if (!await this.budget.take(signal, options.waitMs ?? 0) || signal.aborted) return null;
        const response = await fetch(url, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs ?? 3500)]),
            credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        if (response.status === 429 || response.status === 503) {
            const header = response.headers.get('retry-after') ?? '';
            const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
            this.budget.cooldown(delay > 0 ? delay : response.status === 429 ? 60_000 : 10_000);
        }
        return response.ok ? response.json() : null;
    }
}
