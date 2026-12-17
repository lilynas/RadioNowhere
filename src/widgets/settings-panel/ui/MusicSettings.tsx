"use client";

import { useEffect, useRef, useState } from 'react';
import type { IApiSettings } from '@shared/services/storage-service/settings';
import { testJamendo } from '@features/music-search/lib/jamendo';
import { similarArtists } from '@features/music-search/lib/lastfm';

type Field = 'jamendoClientId' | 'lastfmApiKey';

interface Service {
    field: Field;
    label: string;
    description: string;
    link: string;
    test: (key: string, signal: AbortSignal) => Promise<boolean>;
}

const services: Service[] = [
    {
        field: 'jamendoClientId', label: 'Jamendo Client ID', link: 'https://devportal.jamendo.com/',
        description: '按本期风格选入独立音乐', test: testJamendo,
    },
    {
        field: 'lastfmApiKey', label: 'Last.fm API Key', link: 'https://www.last.fm/api/account/create',
        description: '从相似艺人中发现新歌手',
        test: async (key, signal) => (await similarArtists('Miles Davis', signal, key)).length > 0,
    },
];

function ServiceInput({ service, value, onChange }: {
    service: Service;
    value: string;
    onChange: (value: string) => void;
}) {
    const [status, setStatus] = useState<'idle' | 'checking' | 'ok' | 'failed'>('idle');
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);

    async function check() {
        const current = new AbortController();
        controller.current = current;
        setStatus('checking');
        const ok = await service.test(value.trim(), current.signal).catch(() => false);
        if (!current.signal.aborted) setStatus(ok ? 'ok' : 'failed');
    }

    return (
        <div className="space-y-1.5">
            <div className="flex items-center justify-between">
                <label htmlFor={service.field} className="text-sm text-neutral-200">{service.label}</label>
                <a href={service.link} target="_blank" rel="noreferrer" className="text-xs text-emerald-400 hover:underline">申请</a>
            </div>
            <div className="flex gap-2">
                <input type="password" id={service.field} autoComplete="off" spellCheck={false}
                    value={value} placeholder={service.description} onChange={event => {
                        controller.current?.abort();
                        setStatus('idle');
                        onChange(event.target.value);
                    }}
                    className="min-w-0 flex-1 rounded-xl border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder-neutral-500 focus:border-emerald-500 focus:outline-none" />
                <button type="button" onClick={check} disabled={status === 'checking' || !value.trim()}
                    aria-label={'测试 ' + service.label}
                    className="rounded-xl bg-neutral-800 px-3 text-sm text-emerald-400 hover:bg-neutral-700 disabled:text-neutral-500">
                    {status === 'checking' ? '检查中' : '测试'}
                </button>
            </div>
            <p role="status" className={'text-xs ' + (status === 'failed' ? 'text-amber-300' : 'text-emerald-400')}>
                {status === 'ok' && '已获取可用结果，点击下方 Save 保存设置。'}
                {status === 'failed' && '未获取可用结果，请检查凭据、网络或配额。'}
            </p>
        </div>
    );
}

export default function MusicSettings({ settings, onSettingChange }: {
    settings: IApiSettings;
    onSettingChange: (field: Field, value: string) => void;
}) {
    return (
        <section className="space-y-4 border-t border-neutral-800 pt-4" aria-label="音乐来源">
            <div className="space-y-1">
                <h3 className="text-sm font-medium text-neutral-200">音乐来源与推荐</h3>
                <p className="text-xs leading-5 text-neutral-400">
                    默认使用 <a href="https://music.gdstudio.xyz/" target="_blank" rel="noreferrer" className="underline">GD音乐台</a>。
                    填写以下任一项即可扩展曲库，留空关闭。保存后从下一次编排生效。
                </p>
            </div>
            {services.map(service => (
                <ServiceInput key={service.field} service={service} value={settings[service.field]}
                    onChange={value => onSettingChange(service.field, value)} />
            ))}
            <p className="text-xs leading-5 text-neutral-400">
                凭据保存在本机浏览器，请勿填写应用 Secret。仅供个人学习，使用时请遵守平台条款和曲目许可。
            </p>
        </section>
    );
}
