import { describe, it, expect } from 'vitest';
import { detectAudioFormat } from '@shared/services/audio-service/mixer';
import { LruCache } from '@shared/utils/lru-cache';

describe('detectAudioFormat', () => {
    it('detects WAV (RIFF), MP3 (ID3 & frame sync), OGG, and falls back to PCM', () => {
        const makeBuf = (bytes: number[]) => new Uint8Array(bytes).buffer;

        expect(detectAudioFormat(makeBuf([0x52, 0x49, 0x46, 0x46, 0x00]))).toBe('wav');
        expect(detectAudioFormat(makeBuf([0x49, 0x44, 0x33, 0x03, 0x00]))).toBe('mp3');
        expect(detectAudioFormat(makeBuf([0xff, 0xfb, 0x90, 0x00]))).toBe('mp3');
        expect(detectAudioFormat(makeBuf([0x4f, 0x67, 0x67, 0x53]))).toBe('ogg');
        expect(detectAudioFormat(makeBuf([0x01, 0x02, 0x03, 0x04]))).toBe('pcm');
    });
});

describe('LruCache', () => {
    it('maintains maxSize and evicts least-recently-used key', () => {
        const cache = new LruCache<string, number>(2);
        cache.set('a', 1);
        cache.set('b', 2);
        expect(cache.get('a')).toBe(1); // refresh 'a'
        cache.set('c', 3); // should evict 'b'
        expect(cache.has('b')).toBe(false);
        expect(cache.get('a')).toBe(1);
        expect(cache.get('c')).toBe(3);
    });
});
