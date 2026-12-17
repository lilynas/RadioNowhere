/**
 * Station Registry - 6 大 GTA 风格电台注册表
 * FM 404.2 无处电台 | FM 94.7 爵士 | FM 98.3 蓝调 | FM 100.7 流行 | AM 720 资讯 | FM 104.5 夜话
 */

import jazzSeeds from '../data/seeds/jazz.json';
import bluesSeeds from '../data/seeds/blues.json';
import popSeeds from '../data/seeds/pop.json';
import { StationConfig, StationId, StationShift } from './station-types';

const NOWHERE_STATION: StationConfig = {
    id: 'nowhere',
    frequency: 'FM 404.2',
    name: '无处电台 NOWHERE',
    tagline: 'THE FREQUENCY OF THE LOST',
    accentColor: '#a855f7',
    category: 'music',
    allowedShowTypes: { story: 4, nighttalk: 3, talk: 2, music: 2, drama: 1 },
    shifts: [
        {
            id: 'day',
            label: '漫游频道',
            hours: [6, 21],
            residentPool: [
                { roleId: 'host1', roleName: '禾苗', voiceName: 'Despina', personality: '带着录音笔散步的城市观察员，记得路边小店的声音，聊到一半常推翻自己的猜测。' },
                { roleId: 'host2', roleName: '北河', voiceName: 'Achird', personality: '常坐公交走错站的剪辑师，爱从别人略过的一句话里挑出故事。' },
            ],
            tonePrompt: '从街角一件小事走进陌生人的生活，像递给朋友一卷有环境声的私人磁带。',
            energyRange: [4, 8],
            talkMusicRatio: [55, 45],
        },
        {
            id: 'night',
            label: '深夜失眠频道',
            hours: [21, 6],
            residentPool: [
                { roleId: 'host1', roleName: '北河', voiceName: 'Achird', personality: '夜班剪辑师，爱留着被剪掉的那几秒空白。肯承认自己记错了，不代听众下结论。' },
                { roleId: 'host2', roleName: '禾苗', voiceName: 'Despina', personality: '把声音当路标的散步爱好者，擅长从细节里听出对方的言外之意。' },
            ],
            tonePrompt: '像关灯后给一个还醒着的朋友留语音，允许话没说尽，避开安慰套话。',
            energyRange: [2, 6],
            talkMusicRatio: [50, 50],
        }
    ],
};

const JAZZ_STATION: StationConfig = {
    id: 'jazz',
    frequency: 'FM 94.7',
    name: 'Velvet Blue 爵士台',
    tagline: '黑胶、萨克斯与城市慢节拍',
    accentColor: '#f59e0b',
    category: 'music',
    allowedShowTypes: {
        music: 6,
        nighttalk: 2,
        story: 1,
    },
    shifts: [
        {
            id: 'day',
            label: '日间黑胶档',
            hours: [6, 19],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: '老陆',
                    voiceName: 'Gacrux',
                    personality: '温和博学的黑胶唱片藏家，擅长聊爵士名盘、Bossa Nova 与咖啡馆氛围，语调从容不迫'
                }
            ],
            tonePrompt: '轻松优雅的咖啡馆爵士电台质感，重点聊曲风脉络、乐手编曲细节与白天的惬意节奏。',
            energyRange: [4, 7],
            talkMusicRatio: [25, 75],
        },
        {
            id: 'night',
            label: '深夜黑胶档',
            hours: [19, 6],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: '苏晚',
                    voiceName: 'Aoede',
                    personality: '声音慵懒温暖的深夜爵士女主播，熟知 Cool Jazz、Vocal Jazz 与日本爵士，擅长把音乐和夜色情绪串联起来'
                }
            ],
            tonePrompt: '微醺静谧的深夜爵士俱乐部氛围，说话克制留白，把更多空间留给萨克斯、钢琴与黑胶律动。',
            energyRange: [2, 5],
            talkMusicRatio: [20, 80],
        }
    ],
    musicProfile: {
        genres: Object.keys(jazzSeeds.seedBuckets),
        eras: ['50年代', '60年代', '70年代', '80年代', '90年代', '2000+', '当代'],
        regions: ['美国东岸', '美国西岸', '巴西', '日本', '欧洲'],
        moods: ['慵懒', '微醺', '温暖', '摇摆', '静谧', '复古'],
        songsPerHour: 8,
        seedBuckets: jazzSeeds.seedBuckets,
    },
};

const BLUES_STATION: StationConfig = {
    id: 'blues',
    frequency: 'FM 98.3',
    name: 'Rust Belt 公路蓝调',
    tagline: '失真吉他、老公路与灵魂乐',
    accentColor: '#ea580c',
    category: 'music',
    allowedShowTypes: {
        music: 6,
        story: 2,
        history: 1,
    },
    shifts: [
        {
            id: 'day',
            label: '公路巡航档',
            hours: [6, 20],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: '老雷',
                    voiceName: 'Sadachbia',
                    personality: '嗓音低沉有磁性的公路音乐老炮，爱讲蓝调传奇故事、吉他音色和 60-70 年代摇滚往事，直爽幽默'
                }
            ],
            tonePrompt: '像开着老式皮卡驰骋在夕阳公路上的经典蓝调/摇滚电台，节奏稳健有烟火气。',
            energyRange: [5, 8],
            talkMusicRatio: [22, 78],
        },
        {
            id: 'night',
            label: '午夜酒馆档',
            hours: [20, 6],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: '老雷',
                    voiceName: 'Sadachbia',
                    personality: '深夜酒馆里的老派蓝调 DJ，语速放慢，聊老唱片、灵魂乐与人生起落'
                }
            ],
            tonePrompt: '深夜蓝调酒馆质感，偏向慢板 Delta Blues、Soul Blues 与深情吉他独奏。',
            energyRange: [3, 6],
            talkMusicRatio: [20, 80],
        }
    ],
    musicProfile: {
        genres: Object.keys(bluesSeeds.seedBuckets),
        eras: ['40-50年代', '60年代', '70年代', '80年代', '90年代', '当代'],
        regions: ['密西西比三角洲', '芝加哥', '德州', '英国', '北美'],
        moods: ['沧桑', '炽热', '自由', '怀旧', '深情', '粗粝'],
        songsPerHour: 8,
        seedBuckets: bluesSeeds.seedBuckets,
    },
};

const POP_STATION: StationConfig = {
    id: 'pop',
    frequency: 'FM 100.7',
    name: 'Non-Stop 复古流行',
    tagline: 'CITY POP、DISCO 与不打烊的霓虹节拍',
    accentColor: '#ec4899',
    category: 'music',
    allowedShowTypes: {
        music: 5,
        entertainment: 3,
        talk: 1,
    },
    shifts: [
        {
            id: 'day',
            label: '白日派对档',
            hours: [6, 19],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: 'Momo',
                    voiceName: 'Leda',
                    personality: '元气满满、语速轻快爱聊流行八卦与复古舞曲的活力女 DJ，自带 GTA Non-Stop-Pop 风格'
                }
            ],
            tonePrompt: '轻快明亮的流行舞曲电台，节奏紧凑、充满活力，串联 City Pop、Funk 与经典流行金曲。',
            energyRange: [6, 9],
            talkMusicRatio: [25, 75],
        },
        {
            id: 'night',
            label: '霓虹夜游档',
            hours: [19, 6],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: '阿K',
                    voiceName: 'Puck',
                    personality: '时髦俏皮的都市夜游主播，熟知 80 年代合成器流行、港乐经典与独立流行'
                }
            ],
            tonePrompt: '霓虹都市兜风感，偏向 80s Synthpop、City Pop、Dream Pop 与复古迪斯科。',
            energyRange: [5, 8],
            talkMusicRatio: [22, 78],
        }
    ],
    musicProfile: {
        genres: Object.keys(popSeeds.seedBuckets),
        eras: ['70年代', '80年代', '90年代', '00年代', '10年代', '2020+'],
        regions: ['日本', '欧美', '华语/港台', '全球'],
        moods: ['欢快', '霓虹', '律动', '复古', '浪漫', '时髦'],
        songsPerHour: 9,
        seedBuckets: popSeeds.seedBuckets,
    },
};

const NEWS_STATION: StationConfig = {
    id: 'news',
    frequency: 'AM 720',
    name: '实时资讯台',
    tagline: '全天候要闻、科技前沿与城市简报',
    accentColor: '#38bdf8',
    category: 'news',
    allowedShowTypes: {
        news: 6,
        science: 2,
        interview: 1,
    },
    shifts: [
        {
            id: 'day',
            label: '整点快讯档',
            hours: [6, 20],
            residentPool: [
                {
                    roleId: 'anchor',
                    roleName: '林致',
                    voiceName: 'Charon',
                    personality: '干练克制的新闻男主播，吐字清晰、逻辑严密，擅长快节奏串联要闻与科技趋势'
                },
                {
                    roleId: 'host1',
                    roleName: '林致',
                    voiceName: 'Charon',
                    personality: '干练克制的新闻男主播，吐字清晰、逻辑严密，擅长快节奏串联要闻与科技趋势'
                }
            ],
            tonePrompt: '专业高效的真实资讯广播风格（类似 NPR / 中国之声），信息密度高、几乎不放歌，重点解读当日新闻与科技商业动态。',
            energyRange: [5, 7],
            talkMusicRatio: [100, 0],
        },
        {
            id: 'night',
            label: '晚间深度评论',
            hours: [20, 6],
            residentPool: [
                {
                    roleId: 'anchor',
                    roleName: '沈静',
                    voiceName: 'Kore',
                    personality: '沉稳犀利的深度评论女主播，擅长把热点事件拆解出背后脉络与冷思考'
                },
                {
                    roleId: 'host1',
                    roleName: '沈静',
                    voiceName: 'Kore',
                    personality: '沉稳犀利的深度评论女主播，擅长把热点事件拆解出背后脉络与冷思考'
                }
            ],
            tonePrompt: '晚间深度新闻评论与科技/社会观察，节奏平稳、观点鲜明。',
            energyRange: [3, 6],
            talkMusicRatio: [100, 0],
        }
    ],
};

const TALK_STATION: StationConfig = {
    id: 'talk',
    frequency: 'FM 104.5',
    name: '城市夜话 WCTR',
    tagline: '双人毒舌吐槽、都市奇闻与听众热线',
    accentColor: '#10b981',
    category: 'talk',
    useCallInFilter: true,
    allowedShowTypes: {
        talk: 4,
        entertainment: 3,
        mystery: 2,
        interview: 1,
    },
    shifts: [
        {
            id: 'day',
            label: '热搜辩论场',
            hours: [6, 20],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: '阿哲',
                    voiceName: 'Rasalgethi',
                    personality: '脑洞大、嘴皮子利索的脱口秀主咖，擅长用 GTA 电台式的反讽幽默吐槽当代生活与热搜'
                },
                {
                    roleId: 'host2',
                    roleName: '小鱼',
                    voiceName: 'Laomedeia',
                    personality: '反应极快、爱接梗和拆台的搭档女主持，经常和阿哲互相抬杠，也爱接听奇葩听众热线'
                }
            ],
            tonePrompt: 'GTA WCTR / Chatterbox 风格的高能双人脱口秀，穿插模拟听众热线（speaker 用 guest），对话机智好笑、节奏飞快。',
            energyRange: [6, 9],
            talkMusicRatio: [100, 0],
        },
        {
            id: 'night',
            label: '午夜怪谈热线',
            hours: [20, 6],
            residentPool: [
                {
                    roleId: 'host1',
                    roleName: '阿哲',
                    voiceName: 'Rasalgethi',
                    personality: '深夜怪谈与城市传说主持人，既能把悬疑故事讲得引人入胜，又会在关键时刻幽默解构'
                },
                {
                    roleId: 'host2',
                    roleName: '小鱼',
                    voiceName: 'Laomedeia',
                    personality: '半信半疑的理性派搭档，负责追问细节与接听深夜听众倾诉热线'
                }
            ],
            tonePrompt: '深夜听众热线 + 都市怪谈 + 人生吐槽，可安排 guest 角色作为打进直播间的热线听众。',
            energyRange: [4, 7],
            talkMusicRatio: [100, 0],
        }
    ],
};

export const STATIONS: Record<StationId, StationConfig> = {
    nowhere: NOWHERE_STATION,
    jazz: JAZZ_STATION,
    blues: BLUES_STATION,
    pop: POP_STATION,
    news: NEWS_STATION,
    talk: TALK_STATION,
};

export const STATION_ORDER: StationId[] = ['nowhere', 'jazz', 'blues', 'pop', 'news', 'talk'];

export const DEFAULT_STATION_ID: StationId = 'nowhere';

export function getStation(id?: StationId | string): StationConfig {
    if (id && id in STATIONS) {
        return STATIONS[id as StationId];
    }
    return NOWHERE_STATION;
}

export function getActiveStations(): StationConfig[] {
    return STATION_ORDER.map(id => STATIONS[id]);
}

/**
 * 根据小时匹配当前电台的当班档期（支持跨午夜区间，如 [19, 6]）
 */
export function getCurrentShift(station: StationConfig, hour: number = new Date().getHours()): StationShift {
    const normalizedHour = ((Math.floor(hour) % 24) + 24) % 24;

    for (const shift of station.shifts) {
        const [start, end] = shift.hours;
        if (start < end) {
            if (normalizedHour >= start && normalizedHour < end) {
                return shift;
            }
        } else {
            if (normalizedHour >= start || normalizedHour < end) {
                return shift;
            }
        }
    }

    return station.shifts[0];
}

/**
 * 获取电台种子池总艺人数量
 */
export function getStationSeedPoolSize(station: StationConfig): number {
    if (!station.musicProfile) return 0;
    const unique = new Set<string>();
    for (const artists of Object.values(station.musicProfile.seedBuckets)) {
        for (const artist of artists) {
            unique.add(artist.trim().toLowerCase());
        }
    }
    return unique.size;
}
