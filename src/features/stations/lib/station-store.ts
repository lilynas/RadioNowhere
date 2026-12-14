/**
 * Station Store - 当前激活电台状态（localStorage 持久化 + 变更订阅）
 */

import { DEFAULT_STATION_ID, getStation } from './station-registry';
import { StationConfig, StationId } from './station-types';

const STORAGE_KEY = 'radio_nowhere_active_station';

type StationListener = (stationId: StationId, station: StationConfig) => void;

let currentStationId: StationId = DEFAULT_STATION_ID;
let initialized = false;
const listeners = new Set<StationListener>();

function isBrowser(): boolean {
    return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function ensureInitialized(): void {
    if (initialized) return;
    initialized = true;

    if (!isBrowser()) return;
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
            currentStationId = getStation(stored).id;
        }
    } catch {
        currentStationId = DEFAULT_STATION_ID;
    }
}

export function getActiveStationId(): StationId {
    ensureInitialized();
    return currentStationId;
}

export function getActiveStation(): StationConfig {
    return getStation(getActiveStationId());
}

export function setActiveStationId(stationId: StationId): StationConfig {
    ensureInitialized();
    const resolved = getStation(stationId);
    currentStationId = resolved.id;

    if (isBrowser()) {
        try {
            localStorage.setItem(STORAGE_KEY, resolved.id);
        } catch {
            // ignore storage quota errors
        }
    }

    for (const listener of listeners) {
        listener(resolved.id, resolved);
    }

    return resolved;
}

export function onStationChange(listener: StationListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
