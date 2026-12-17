import { getHistory } from '@features/history-tracking/lib/history-manager';
import { getCurrentShift } from '@features/stations/lib/station-registry';
import type { StationConfig, StationId, StationShift } from '@features/stations/lib/station-types';

interface Angle {
    question: string;
    buckets?: [string, string];
    artists?: string[];
    tag?: string;
    shift?: 'day' | 'night';
}

interface Format {
    minutes: number;
    tracks: number;
    direction: string;
    angles: Angle[];
}

// 每个问题只规定切入点。具体题目由本期曲目、时段、来信或电讯稿决定。
const FORMATS: Record<StationId, Format> = {
    jazz: {
        minutes: 15, tracks: 4,
        direction: '像两个人挤在一只音箱前挑唱片。DJ 先点一个可以跟着数、哼或拍的细节，搭档可以听出相反的效果。下一首换一个乐手来试这件事。',
        angles: [
            { question: '主角歇一口气，谁接走了那半句？', buckets: ['Cool Jazz', 'Vocal Jazz'] },
            { question: '脚下的拍子很稳，旋律为什么像在赶路？', buckets: ['Bebop', 'Hard Bop'], shift: 'day' },
            { question: '把鼓听轻一点，还能找到摇摆的重心吗？', buckets: ['Bossa Nova', 'Cool Jazz'] },
            { question: '从一小段反复的低音，能听出几种不同的推力？', buckets: ['Soul & Spiritual Jazz', 'Jazz Fusion'] },
            { question: '当人声不唱词，怎么跟乐器抢一句话？', buckets: ['Vocal Jazz', 'Bossa Nova'], shift: 'night' },
            { question: '一句旋律绕了多远，耳朵才认出它回来了？', buckets: ['Hard Bop', 'Japanese & Contemporary Jazz'] },
        ],
    },
    blues: {
        minutes: 15, tracks: 4,
        direction: '老雷拿一小句唱腔跟一小句琴较劲。先说自己的偏心，再挑一首让自己犯难的。声音要能学出来，少讲传奇和公路风景。',
        angles: [
            { question: '人唱完那一句，琴是在帮腔还是顶嘴？', buckets: ['Delta & Acoustic Blues', 'Chicago Blues'] },
            { question: '同一个弯音，何时像叹气，何时像在挑衅？', buckets: ['Electric & Modern Blues', 'Blues Rock'] },
            { question: '脚跟先着地还是肩膀先动，谁在催你踩油门？', buckets: ['Classic Road Rock', 'Blues Rock'], shift: 'day' },
            { question: '唱到最疼的地方，为什么有人反倒收了声？', buckets: ['Soul & R&B Blues', 'Delta & Acoustic Blues'], shift: 'night' },
            { question: '一把琴进了乐队，哪些缝隙还能留给它？', buckets: ['Chicago Blues', 'Electric & Modern Blues'] },
            { question: '一句话唱第二遍，换个重音还能是原来的意思吗？', buckets: ['Soul & R&B Blues', 'Chicago Blues'] },
        ],
    },
    pop: {
        minutes: 15, tracks: 4,
        direction: '把选歌做成一场可以跟着玩的盲听。押注下一处记忆点，歌后认输或翻盘。短句切入，别念歌手履历，也别用霓虹街景代替听歌。',
        angles: [
            { question: '副歌还没来，哪一小节已经把歌名出卖了？', buckets: ['Japanese City Pop', 'Mandopop & Cantopop Classics'] },
            { question: '只给前奏五秒，先认出鼓机还是合成器？', buckets: ['80s Synthpop & New Wave', 'Japanese City Pop'], shift: 'night' },
            { question: '把主唱静音，贝斯还能不能撑住舞池？', buckets: ['Funk & Disco', 'Modern Pop & Dance'] },
            { question: '明明唱得很丧，脚却在哪一拍开始动了？', buckets: ['Indie & Dream Pop', '80s Synthpop & New Wave'] },
            { question: '哪个不起眼的伴唱比主旋律还难忘？', buckets: ['Mandopop & Cantopop Classics', 'Funk & Disco'] },
            { question: '最后一次副歌还能怎么骗耳朵一下？', buckets: ['Modern Pop & Dance', 'Indie & Dream Pop'], shift: 'day' },
        ],
    },
    nowhere: {
        minutes: 12, tracks: 2,
        direction: '做一期有声音线索的私人小纪录。选定一件东西和一个具体的人，从一个动作开始。两首独立音乐分别给同一场景配两种解释，歌后让人重新理解开头。',
        angles: [
            { question: '搬走以后，还认得原来那条街的哪种声音？', tag: 'indie', artists: ['陈绮贞', '安溥', '声音玩具', '惘闻', '林生祥', '雀斑'] },
            { question: '错过一班车，多出来的十分钟给了谁？', tag: 'indiepop', artists: ['落日飞车', '房东的猫', '棱镜', '好妹妹', '甜约翰', '椅子乐团'] },
            { question: '手机里那段舍不得删的录音，最后几秒录到了什么？', tag: 'piano+ambient', artists: ['Ólafur Arnalds', 'Nils Frahm', 'Hania Rani', '坂本龙一', 'Max Richter', 'Goldmund'] },
            { question: '打烊前最后一个客人，为什么总挑这时候来？', tag: 'singersongwriter', artists: ['万芳', '陈珊妮', '雷光夏', '黄小桢', '莫文蔚', '张悬'] },
            { question: '一个没送出去的包裹，怎么又回到了出发点？', tag: 'acoustic+folk', artists: ['Kings of Convenience', 'José González', 'Iron & Wine', 'Nick Drake', 'The Paper Kites', 'Sufjan Stevens'] },
        ],
    },
    talk: {
        minutes: 12, tracks: 0,
        direction: '阿哲先替当事人找个听上去很合理的借口，小鱼抓他话里的漏洞。中段让两人换位或暴露自己的双标。把最早的一个词留到最后再用一次，意思得变。允许不和解。',
        angles: [
            { question: '群里没人肯第一个说不，谁在替所有人做决定？', shift: 'day' },
            { question: '熟人打折到底是谁欠谁一次人情？', shift: 'day' },
            { question: '谁把一件自愿的小事变成了轮班表？', shift: 'day' },
            { question: '看到一条意外撤回的消息，该装没看见吗？' },
            { question: '两个人都记得的那件小事，为什么时间对不上？' },
            { question: '合租屋里多出来的东西，谁先承认动过？', shift: 'night' },
            { question: '只有夜班的人知道的规矩，第一天谁教的？', shift: 'night' },
            { question: '陌生人为什么知道一个只有家里人才叫的小名？', shift: 'night' },
        ],
    },
    news: {
        minutes: 4, tracks: 0,
        direction: '播音台先报信源和变化，接着由另一人追问一句听众最可能误解的地方。分清已证实的事实、预期和评论。没有材料就缩短，不模拟现场采访。',
        angles: [
            { question: '这批消息里，哪项变化会最先影响普通人的一天？' },
            { question: '电讯稿里的哪个数字最需要解释它的比较基准？' },
            { question: '哪件事已经发生，哪件还只在计划里？' },
            { question: '把今天的进展按先后摆好，下一步还有什么待确认？' },
        ],
    },
};

export interface EpisodePlan {
    station: StationConfig;
    shift: StationShift;
    angle: Angle;
    direction: string;
    duration: number;
    trackCount: number;
    trackSeconds: number;
    talkChars: number;
}

export const CHARS_PER_SECOND = 4;

export function planEpisode(
    station: StationConfig,
    duration?: number,
    shift = getCurrentShift(station),
    rng = Math.random,
): EpisodePlan {
    const format = FORMATS[station.id];
    const history = getHistory(station.id);
    const angles = format.angles.filter(a => !a.shift || a.shift === shift.id);
    const recent = history.recentShows.slice(-(angles.length - 1)).map(show => show.angle);
    const fresh = angles.filter(a => !recent.includes(a.question));
    const lastBucket = history.recentSongs.at(-1)?.bucket;
    const contrasting = fresh.filter(a => !lastBucket || !a.buckets?.includes(lastBucket));
    const pool = contrasting.length ? contrasting : fresh;
    const angle = pool[Math.floor(rng() * pool.length)];
    const seconds = duration && duration > 0 ? duration : format.minutes * 60;
    const musicSeconds = Math.round(seconds * shift.talkMusicRatio[1] / 100);
    const trackCount = Math.min(format.tracks, Math.ceil(musicSeconds / 180));
    const trackSeconds = trackCount ? Math.min(210, Math.round(musicSeconds / trackCount)) : 0;
    return {
        station, shift, angle, direction: format.direction, duration: seconds, trackCount, trackSeconds,
        talkChars: (seconds - trackSeconds * trackCount) * CHARS_PER_SECOND,
    };
}
