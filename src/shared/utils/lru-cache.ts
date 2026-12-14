/**
 * 轻量 LRU 缓存（基于 Map 插入顺序）
 */
export class LruCache<K, V> {
    private readonly maxSize: number;
    private readonly store = new Map<K, V>();

    constructor(maxSize: number) {
        if (maxSize <= 0) {
            throw new Error('LruCache maxSize must be > 0');
        }
        this.maxSize = maxSize;
    }

    get(key: K): V | undefined {
        if (!this.store.has(key)) return undefined;
        const value = this.store.get(key)!;
        // 刷新为最近使用
        this.store.delete(key);
        this.store.set(key, value);
        return value;
    }

    has(key: K): boolean {
        return this.store.has(key);
    }

    set(key: K, value: V): void {
        if (this.store.has(key)) {
            this.store.delete(key);
        } else if (this.store.size >= this.maxSize) {
            const oldestKey = this.store.keys().next().value;
            if (oldestKey !== undefined) {
                this.store.delete(oldestKey);
            }
        }
        this.store.set(key, value);
    }

    delete(key: K): boolean {
        return this.store.delete(key);
    }

    clear(): void {
        this.store.clear();
    }

    get size(): number {
        return this.store.size;
    }
}
