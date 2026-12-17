import { LruCache } from '@shared/utils/lru-cache';

const confirmed = new LruCache<string, number>(60);

/** 让浏览器检查流的元数据，不依赖 CDN 提供 CORS 或支持 HEAD。 */
export async function canStream(url: string, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    if (typeof Audio === 'undefined' || (confirmed.get(url) ?? 0) > Date.now()) return true;
    return new Promise(resolve => {
        const audio = new Audio();
        // 部分移动浏览器在用户操作前忽略 preload，超时交给播放器再试。
        const timer = setTimeout(() => finish(!signal?.aborted), 2500);
        const abort = () => finish(false);
        const finish = (ok: boolean) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            audio.onloadedmetadata = audio.onerror = null;
            audio.removeAttribute('src');
            audio.load();
            resolve(ok);
        };
        signal?.addEventListener('abort', abort, { once: true });
        audio.preload = 'metadata';
        audio.onerror = abort;
        audio.onloadedmetadata = () => {
            confirmed.set(url, Date.now() + 300_000);
            finish(true);
        };
        audio.src = url;
    });
}
