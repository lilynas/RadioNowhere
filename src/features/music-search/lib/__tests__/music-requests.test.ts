import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MusicRequests, RequestBudget } from '../music-requests';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('服务商请求控制', () => {
    it('同时遵守短窗和长窗限制，不超时排队', async () => {
        const budget = new RequestBudget([[5, 10_000], [10, 60_000]]);
        const signal = new AbortController().signal;
        const take = () => budget.take(signal, 0);
        expect((await Promise.all(Array.from({ length: 6 }, take))).filter(Boolean)).toHaveLength(5);
        const next = budget.take(signal, 10_000);
        await vi.advanceTimersByTimeAsync(9999);
        expect(await take()).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await next).toBe(true);
        expect((await Promise.all(Array.from({ length: 5 }, take))).filter(Boolean)).toHaveLength(4);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(await budget.take(signal, 10_000)).toBe(false);
        await vi.advanceTimersByTimeAsync(40_000);
        expect(await take()).toBe(true);
    });

    it('在队列中切台会立即取消，旧请求不消耗配额', async () => {
        const requests = new MusicRequests(new RequestBudget([[1, 3000]]));
        const fetcher = vi.fn(async () => Response.json('ok'));
        vi.stubGlobal('fetch', fetcher);
        const controller = new AbortController();
        await requests.get('first', String);
        const queued = requests.get('second', String, { signal: controller.signal, waitMs: 4000 });
        controller.abort();
        expect(await queued).toBeNull();
        await vi.advanceTimersByTimeAsync(3000);
        expect(await requests.get('third', String)).toBe('ok');
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('共享请求时仅取消退出者，缓存过期或强制刷新才再次调用', async () => {
        const requests = new MusicRequests(new RequestBudget([[5, 10_000]]));
        const fetcher = vi.fn(async () => Response.json('ok'));
        vi.stubGlobal('fetch', fetcher);
        const controller = new AbortController();
        const first = requests.get('one', String, { signal: controller.signal, ttl: 1000 });
        const second = requests.get('one', String, { ttl: 1000 });
        controller.abort();
        expect(await Promise.all([first, second])).toEqual([null, 'ok']);
        expect(await requests.get('one', String)).toBe('ok');
        expect(fetcher).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(1000);
        await requests.get('one', String, { ttl: 1000 });
        await requests.get('one', String, { refresh: true });
        expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it('遇到限流按 Retry-After 暂停整个服务商，其他服务商继续工作', async () => {
        const gd = new MusicRequests(new RequestBudget([[2, 1000]]));
        const independent = new MusicRequests(new RequestBudget([[2, 1000]]));
        const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, {
            status: 429, headers: { 'Retry-After': '30' },
        })).mockImplementation(async () => Response.json('ok'));
        vi.stubGlobal('fetch', fetcher);
        expect(await gd.get('a', String)).toBeNull();
        expect(await gd.get('b', String)).toBeNull();
        expect(await independent.get('c', String)).toBe('ok');
        expect(fetcher).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(await gd.get('b', String)).toBe('ok');
    });
});
