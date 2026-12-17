/**
 * Director 共享类型定义
 */

import {
    ShowTimeline,
    TimelineBlock,
    PlayerState,
    MusicBlock
} from '@shared/types/radio-core';
import type { MusicTrack } from '@features/music-search/lib/music-provider';

/**
 * 执行上下文 - 当前节目的状态
 */
export interface ExecutionContext {
    timeline: ShowTimeline;
    currentBlockIndex: number;
    isPaused: boolean;
    onStateChange?: (state: PlayerState) => void;
    onBlockStart?: (block: TimelineBlock, index: number) => void;
    onBlockEnd?: (block: TimelineBlock) => void;
    onError?: (error: Error, block?: TimelineBlock) => void;
    onTimelineReady?: (timeline: ShowTimeline) => void;
}

/**
 * Director 共享状态 - 在模块间传递
 */
export interface DirectorState {
    // 执行上下文
    context: ExecutionContext | null;
    isRunning: boolean;

    // Session 控制
    currentSessionId: number;
    skipRequested: boolean;
    targetBlockIndex: number;

    // 缓存
    preparedAudio: Map<string, ArrayBuffer>;
    musicCache: Map<string, MusicTrack>;
    musicReadyUntil: Map<string, number>;
    musicAbort: AbortController;
    isPreparing: Set<string>;
}

export function cancelMusicRequests(state: DirectorState) {
    state.musicAbort.abort();
    state.musicAbort = new AbortController();
}

export function musicBlockKey(block: MusicBlock): string {
    const source = block.track?.source ?? block.source;
    const id = block.track?.id ?? block.trackId;
    return source && id ? source + ':' + id : 'search:' + block.search;
}

/**
 * 创建默认状态
 */
export function createDefaultState(): DirectorState {
    return {
        context: null,
        isRunning: false,
        currentSessionId: 0,
        skipRequested: false,
        targetBlockIndex: -1,
        preparedAudio: new Map(),
        musicCache: new Map(),
        musicReadyUntil: new Map(),
        musicAbort: new AbortController(),
        isPreparing: new Set(),
    };
}
