import type { MusicBlock, ScriptLine, ShowTimeline, TalkBlock } from '@shared/types/radio-core';
import type { Cast } from './cast-system';
import { CHARS_PER_SECOND } from './episode-plan';
import { EpisodeMusic } from './episode-music';
import { artistKey, titleKey } from '@features/music-search/lib/music-provider';

export function spokenLength(text: string): number {
    return text.replace(/[a-z]+/gi, '字字').replace(/[^\p{L}\p{N}]/gu, '').length;
}

export function estimateDuration(blocks: ShowTimeline['blocks']): number {
    let seconds = 0;
    for (const block of blocks) {
        if (block.type === 'music') seconds += block.duration ?? 0;
        if (block.type === 'talk') {
            for (const line of block.scripts) {
                seconds += spokenLength(line.text) / CHARS_PER_SECOND + (line.pause ?? 0) / 1000;
            }
        }
    }
    return Math.round(seconds);
}

export interface Draft {
    title: string;
    blocks: Array<TalkBlock | MusicBlock>;
    chars: number;
    issues: string[];
}

// 编剧按内容分段。播放再按语音合成容量切小块，避免整段因单次合成过长而跳过。
function splitTalk(scripts: ScriptLine[], opening: boolean): TalkBlock[] {
    const result: TalkBlock[] = [];
    let length = 0;
    for (const line of scripts) {
        const sentences = line.text.match(/[^。！？!?，,]{1,100}[。！？!?，,]*/gu) || [line.text];
        let text = '';
        const push = (pause?: number) => {
            let current = result.at(-1);
            const limit = opening && result.length === 1 ? 100 : 200;
            if (!current || length + text.length > limit || current.scripts.length >= 6) {
                current = { type: 'talk', id: '', scripts: [] };
                result.push(current);
                length = 0;
            }
            current.scripts.push({ ...line, text, pause });
            length += text.length;
            text = '';
        };
        for (const sentence of sentences) {
            if (text && text.length + sentence.length > 110) push();
            text += sentence;
        }
        if (text) push(line.pause);
    }
    return result;
}

function castLine(script: ScriptLine, cast: Cast): ScriptLine {
    const member = cast.members.find(m => m.roleId === script.speaker || m.roleName === script.speaker)
        ?? (script.speaker === 'host1' ? cast.members[0] : undefined);
    if (!member) throw new Error('未列入阵容的 speaker ' + script.speaker + '，请使用指定角色 ID。');
    const text = script.text.trim();
    const pause = Number.isFinite(script.pause) ? Math.min(700, Math.max(0, script.pause!)) : undefined;
    return {
        speaker: member.roleId, text, pause, mood: script.mood,
        voiceName: member.voiceName, voiceStyle: member.roleName + '，' + member.personality,
    };
}

export function reviewDraft(
    raw: ShowTimeline, cast: Cast, music: EpisodeMusic, previous: ShowTimeline['blocks'],
    targetChars: number, isNews: boolean, coHosts: boolean,
): Draft {
    const issues: string[] = [];
    const blocks: Draft['blocks'] = [];
    const lines: ScriptLine[] = [];
    const artists = new Set<string>();
    const songs = new Set<string>();
    const previousLines = new Set(previous.flatMap(b => b.type === 'talk' ? b.scripts.map(s => s.text) : []));
    for (const block of raw.blocks) {
        if (block.type === 'talk' && Array.isArray(block.scripts)) {
            const scripts = block.scripts.filter(s => typeof s?.text === 'string' && spokenLength(s.text))
                .map(s => castLine(s, cast))
                .filter(line => {
                    if (line.text.length < 15) return true;
                    if (previousLines.has(line.text)) return false;
                    previousLines.add(line.text);
                    return true;
                });
            lines.push(...scripts);
            blocks.push(...splitTalk(scripts, !blocks.length && !previous.length));
        } else if (block.type === 'music') {
            const selected = music.resolve(block);
            if (!selected?.track) throw new Error('曲目不存在，请只在 music.search 填本期备选编号。纯口播时移除全部 music 块。');
            const keys = selected.track.artist.map(artistKey);
            const song = titleKey(selected.track.name);
            if (keys.some(key => artists.has(key)) || songs.has(song)) throw new Error('曲目或艺人重复，请换另一位候选艺人。');
            keys.forEach(key => artists.add(key));
            songs.add(song);
            if (blocks.at(-1)?.type !== 'talk') issues.push('每首歌前都需要有内容的口播衔接。');
            blocks.push(selected);
        } else {
            throw new Error('仅接受 talk 和 music 块。');
        }
    }

    if (!lines.length) throw new Error('缺少可播台词。');
    if (songs.size !== music.targetCount) issues.push('需要 ' + music.targetCount + ' 首不同艺人的曲目，已选 ' + songs.size + ' 首。');
    if (blocks.at(-1)?.type === 'music') issues.push('末曲之后还要回到开头的问题。');

    const chars = lines.reduce((total, line) => total + spokenLength(line.text), 0);
    if (!isNews && chars < targetChars * 0.8) {
        issues.push('可播台词只有 ' + chars + ' 字。补足到约 ' + targetChars + ' 字，展开一个有动作和后果的片段，让后面的回应因它而改变。');
    }
    if (coHosts) {
        const turns = lines.filter(s => s.speaker === 'host1' || s.speaker === 'host2');
        const changes = turns.filter((s, i) => i && turns[i - 1].speaker !== s.speaker).length;
        if (changes < Math.max(3, Math.ceil(targetChars / 90))) {
            issues.push('阿哲和小鱼都要参与，多用短追问打断长叙述，抓着对方刚说过的事实继续聊。');
        }
    }
    return { title: typeof raw.title === 'string' ? raw.title.trim() : '', blocks, chars, issues };
}
