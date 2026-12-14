"use client";

import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Radio, X } from 'lucide-react';
import { getActiveStations, getCurrentShift, STATION_ORDER } from '@features/stations/lib/station-registry';
import { StationId } from '@features/stations/lib/station-types';

interface StationWheelProps {
    activeStationId: StationId;
    isOpen: boolean;
    onClose: () => void;
    onSelectStation: (stationId: StationId) => void;
}

const SHORT_LABELS: Record<StationId, string> = {
    nowhere: '无处电台',
    jazz: '蓝调爵士',
    blues: '公路蓝调',
    pop: '复古流行',
    news: '实时资讯',
    talk: '城市夜话',
};

export default function StationWheel({
    activeStationId,
    isOpen,
    onClose,
    onSelectStation,
}: StationWheelProps) {
    const stations = getActiveStations();
    const activeStation = stations.find(s => s.id === activeStationId) || stations[0];
    const activeShift = getCurrentShift(activeStation);

    // 全局快捷键：Q/E 切台，1-6 直达，Esc 关闭轮盘
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable)
            ) {
                return;
            }

            if (e.key === 'Escape' && isOpen) {
                onClose();
                return;
            }

            if (e.key === 'q' || e.key === 'Q') {
                const idx = STATION_ORDER.indexOf(activeStationId);
                const prev = STATION_ORDER[(idx - 1 + STATION_ORDER.length) % STATION_ORDER.length];
                onSelectStation(prev);
            } else if (e.key === 'e' || e.key === 'E') {
                const idx = STATION_ORDER.indexOf(activeStationId);
                const next = STATION_ORDER[(idx + 1) % STATION_ORDER.length];
                onSelectStation(next);
            } else if (e.key >= '1' && e.key <= '6') {
                const targetId = STATION_ORDER[Number(e.key) - 1];
                if (targetId) {
                    onSelectStation(targetId);
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [activeStationId, isOpen, onClose, onSelectStation]);

    return (
        <AnimatePresence>
            {isOpen && (
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={onClose}
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
                >
                    <motion.div
                        initial={{ scale: 0.9, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.9, opacity: 0 }}
                        transition={{ type: 'spring', damping: 24, stiffness: 320 }}
                        onClick={(e) => e.stopPropagation()}
                        className="relative w-full max-w-[380px] aspect-square rounded-full border border-white/10 bg-neutral-950/90 shadow-2xl flex items-center justify-center"
                    >
                        {/* Close button */}
                        <button
                            onClick={onClose}
                            aria-label="Close Radio Wheel"
                            className="absolute -top-3 -right-3 p-2 rounded-full bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-white/10 transition-colors"
                        >
                            <X size={16} />
                        </button>

                        {/* Center Station Info Hub */}
                        <div className="w-40 h-40 rounded-full bg-black/90 border border-white/15 flex flex-col items-center justify-center text-center px-4 shadow-inner z-10">
                            <span
                                className="text-[11px] font-mono tracking-widest font-bold"
                                style={{ color: activeStation.accentColor }}
                            >
                                {activeStation.frequency}
                            </span>
                            <span className="text-sm font-bold text-white mt-0.5 line-clamp-1">
                                {SHORT_LABELS[activeStation.id]}
                            </span>
                            <span className="text-[10px] text-neutral-400 mt-1 line-clamp-1">
                                {activeShift.label}
                                {activeShift.residentPool[0] ? ` · ${activeShift.residentPool[0].roleName}` : ''}
                            </span>
                            <span className="text-[9px] text-neutral-500 font-mono mt-2">
                                Q / E · 1-6 切台
                            </span>
                        </div>

                        {/* Radial Station Nodes */}
                        {stations.map((station, index) => {
                            const angleDeg = (index * 360) / stations.length - 90;
                            const angleRad = (angleDeg * Math.PI) / 180;
                            const radius = 132;
                            const x = Math.cos(angleRad) * radius;
                            const y = Math.sin(angleRad) * radius;
                            const isActive = station.id === activeStationId;

                            return (
                                <button
                                    key={station.id}
                                    onClick={() => {
                                        onSelectStation(station.id);
                                        onClose();
                                    }}
                                    style={{
                                        transform: `translate(${x}px, ${y}px)`,
                                        borderColor: isActive ? station.accentColor : 'rgba(255,255,255,0.12)',
                                        boxShadow: isActive ? `0 0 24px ${station.accentColor}55` : undefined,
                                    }}
                                    className={`absolute w-20 h-20 rounded-full border-2 flex flex-col items-center justify-center text-center transition-all hover:scale-110 ${
                                        isActive
                                            ? 'bg-neutral-900 text-white scale-105'
                                            : 'bg-neutral-900/80 text-neutral-400 hover:text-white hover:bg-neutral-800'
                                    }`}
                                >
                                    <span className="text-[9px] font-mono opacity-60">{index + 1}</span>
                                    <Radio size={14} style={{ color: station.accentColor }} className="my-0.5" />
                                    <span className="text-[10px] font-semibold leading-tight">
                                        {SHORT_LABELS[station.id]}
                                    </span>
                                    <span className="text-[8px] font-mono opacity-60">
                                        {station.frequency}
                                    </span>
                                </button>
                            );
                        })}
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
