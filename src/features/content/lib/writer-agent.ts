import { AGENT } from '@shared/utils/constants';
import { callChatCompletion, ChatMessage } from '@shared/services/ai-service';
import { ShowTimeline } from '@shared/types/radio-core';
import { globalState } from '@shared/stores/global-state';
import { radioMonitor } from '@shared/services/monitor-service';
import { getUserPreferencePromptContext } from '@features/user-preferences/lib';
import { getActiveStation } from '@features/stations/lib/station-store';
import { StationConfig } from '@features/stations/lib/station-types';
import { computeAndLogDiversityStats } from '@features/stations/lib/music-discovery';
import { buildWorldSnapshot, formatWorldSnapshotForPrompt } from '@features/real-world/lib/world-snapshot';
import { executeToolCall, getHistoryContext, getToolsDescription } from './writer-tools';
import { parseResponse } from './response-parser';
import { getShowConfig } from './show-config';
import { buildPromptByType } from './prompt-templates';
import { Cast, castDirector, ShowType } from './cast-system';
import { CHARS_PER_SECOND, EpisodePlan, planEpisode } from './episode-plan';
import { EpisodeMusic } from './episode-music';
import { Draft, estimateDuration, reviewDraft } from './episode-script';

interface WriterOptions {
    station?: StationConfig;
    previous?: ShowTimeline;
    onPreview?: (url: string, source: string) => void;
    signal?: AbortSignal;
    /** 长谈话可以先播第一段，后续段落追加至同一期。 */
    onProgress?: (timeline: ShowTimeline) => void;
}

const ACTS = [
    '从一件小事的中途切入，先把两个人各自觉得理所当然的地方讲透。留下一处具体的疑点，先别解开，不收尾。',
    '紧接上句作出回应。用一个新细节把先前的解释推翻，让其中一人换到对方的位置试一次。不要开场或收尾。',
    '接着刚才那处最难回答的地方，追到有人改口或承认自己也做过。用第一段那个细节收尾。不要重播开场，也不要复盘节目。',
];

function writingTask(plan: EpisodePlan, cast: Cast, music: EpisodeMusic, chars: number, act: number, parts: number): string {
    const tracks = music.targetCount;
    const example = { type: 'talk', scripts: [{ speaker: cast.members[0].roleId, text: '台词原话' }] };
    const structure = tracks
        ? '插入 ' + tracks + ' 首歌，每首约 ' + plan.trackSeconds + ' 秒。每个音乐块形如 {"type":"music","search":"M1"}。每两首之间都有能独立听懂的对话，最后一首之后也要回来。'
        : '只交口播块。';
    const part = parts === 1 ? '交完整一期。' : '只交第 ' + (act + 1) + '/' + parts + ' 段。' + ACTS[act];
    return [
        part, structure,
        '本次口播约 ' + chars + ' 个汉字，字数只算 text。每人一口气说完的内容放一条，短回应可以只有两三个字。按场景拆成多个 talk 块。',
        '交稿格式 {"title":"具体题目","blocks":[...]}。单个口播块的结构为 ' + JSON.stringify(example) + '。mood 可省略，可选 cheerful, calm, excited, serious, warm, playful, melancholy, mysterious。',
    ].join('\n');
}

export class WriterAgent {
    private currentCast: Cast | null = null;

    getCurrentCast(): Cast | null {
        return this.currentCast;
    }

    async generateTimeline(
        duration?: number,
        theme?: string,
        userRequest?: string,
        showType?: ShowType,
        options?: WriterOptions,
    ): Promise<ShowTimeline> {
        const station = options?.station ?? getActiveStation();
        const signal = options?.signal;
        signal?.throwIfAborted();
        const plan = planEpisode(station, duration);
        const type = showType ?? castDirector.randomShowType(station.allowedShowTypes);
        const config = getShowConfig(type);
        const cast = castDirector.selectCast(type, {
            residentPool: plan.shift.residentPool,
            coHosts: station.id === 'talk',
        });
        const music = new EpisodeMusic(plan, options?.previous);
        radioMonitor.updateStatus('WRITER', 'BUSY', station.frequency + ' · ' + plan.angle.question);

        // 并行备料，脚本只引用本次检索的录音，不靠模型猜歌手、版本或时长。
        const [world] = await Promise.all([
            buildWorldSnapshot(station).then(snapshot => formatWorldSnapshotForPrompt(station, snapshot)).catch(() => ''),
            music.load(signal, options?.onPreview),
        ]);
        signal?.throwIfAborted();
        if (plan.trackCount) computeAndLogDiversityStats(station);
        const isNews = station.id === 'news' || type === 'news';
        const tools = ['check_duplicate', 'fetch_weather'];
        if (isNews || station.id === 'talk') tools.push('fetch_news');
        if (music.targetCount) tools.push('get_lyrics');
        const history = [getHistoryContext(station.id), ...globalState.getRecentTopics(4)].filter(Boolean);
        const noRecords = plan.trackCount > 0 && !music.targetCount;
        const system = buildPromptByType(type, {
            plan, showType: type, showTypeLabel: cast.showName,
            castDescription: castDirector.getCastDescription(cast),
            timeContext: world,
            toolsDescription: getToolsDescription(tools),
            historyContext: history.length ? '下面是本站前情。可接一句老梗，切勿照搬旧题。\n' + history.join('\n') : '',
            theme, userRequest,
            extraSections: [getUserPreferencePromptContext(), music.describe(),
                noRecords ? '音源暂缺。本期改成主持人围绕同一个听点的清谈，跳过试听、放歌与歌后点评。' : ''],
        }, noRecords ? { ...config, promptTemplate: 'talk' } : config);

        const id = 'episode-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        const timeline: ShowTimeline = {
            id, title: theme || plan.angle.question, blocks: [], estimatedDuration: 0,
            metadata: { stationId: station.id, cast, angle: plan.angle.question, theme },
        };
        const missingSeconds = (plan.trackCount - music.targetCount) * plan.trackSeconds;
        const budget = Math.min(plan.talkChars + missingSeconds * CHARS_PER_SECOND, 3000);
        const parts = !isNews && !music.targetCount && budget > 1600 ? ACTS.length : 1;
        let remaining = budget;
        const messages: ChatMessage[] = [{ role: 'system', content: system }];

        for (let act = 0; act < parts; act++) {
            const target = Math.max(Math.round(budget / parts / 2), Math.round(remaining / (parts - act)));
            const task = writingTask(plan, cast, music, target, act, parts);
            messages.push({ role: 'user', content: task });
            const draft = await this.writePart(messages, tools, target, timeline, music, isNews, signal);
            signal?.throwIfAborted();
            if (!draft) break;
            if (!act && draft.title) timeline.title = draft.title;
            remaining -= draft.chars;
            for (const block of draft.blocks) {
                block.id = id + '-' + timeline.blocks.length;
                timeline.blocks.push(block);
            }
            timeline.estimatedDuration = estimateDuration(timeline.blocks);
            this.currentCast = cast;
            options?.onProgress?.(timeline);
            // 续写只保留实际采用的台词，不把退稿、编号或合成指令带到下一幕。
            messages.push({ role: 'assistant', content: JSON.stringify({
                title: timeline.title,
                blocks: draft.blocks.map(b => b.type === 'talk'
                    ? { type: 'talk', scripts: b.scripts.map(({ speaker, text }) => ({ speaker, text })) }
                    : b),
            }) });
        }
        if (!timeline.blocks.length) {
            radioMonitor.updateStatus('WRITER', 'ERROR', '没有可用稿件');
            const records = music.backupSet();
            if (!records.length) throw new Error('没有生成可播台本，稍后重试');
            const dj = cast.members[0];
            timeline.blocks = records.flatMap((record, i): ShowTimeline['blocks'] => [
                {
                    type: 'talk', id: id + '-intro-' + i,
                    scripts: [{
                        speaker: dj.roleId, voiceName: dj.voiceName, voiceStyle: dj.personality,
                        text: (i === 0 ? plan.angle.question + ' ' : '') + record.artist + '，《' + record.track?.name + '》。',
                    }],
                },
                { ...record, id: id + '-track-' + i },
            ]);
            timeline.estimatedDuration = estimateDuration(timeline.blocks);
            this.currentCast = cast;
            radioMonitor.log('WRITER', '改播本期已核验的备选曲目', 'warn');
        }
        radioMonitor.updateStatus('WRITER', 'IDLE', timeline.title + ' · 预计 ' + timeline.estimatedDuration + ' 秒');
        return timeline;
    }

    private async writePart(
        context: ChatMessage[], tools: string[], target: number, timeline: ShowTimeline,
        music: EpisodeMusic, isNews: boolean, signal?: AbortSignal,
    ): Promise<Draft | undefined> {
        const messages = [...context];
        const { cast, stationId } = timeline.metadata!;
        let best: Draft | undefined;
        let submissions = 0;
        for (let loop = 0; loop < AGENT.MAX_REACT_LOOPS; loop++) {
            signal?.throwIfAborted();
            let response: string;
            try {
                response = await this.callReActAI(messages, signal);
            } catch (error) {
                if (signal?.aborted || (error as Error).name === 'AbortError') throw error;
                radioMonitor.log('WRITER', '本段生成失败 ' + error, 'warn');
                break;
            }
            signal?.throwIfAborted();
            radioMonitor.emitThought('output', response);
            messages.push({ role: 'assistant', content: response });
            const tool = this.parseToolCall(response);
            if (tool && tool.name !== 'submit_show') {
                const result = tools.includes(tool.name)
                    ? await executeToolCall(tool.name, tool.args, parseResponse, stationId)
                    : { success: false, error: '曲目已预选，仅用本期备选编号。请直接交稿。' };
                radioMonitor.emitThought('tool_result', JSON.stringify(result), tool.name);
                messages.push({ role: 'user', content: JSON.stringify(result) });
                continue;
            }
            // 直接 JSON、submit_show 对象和字符串都必须通过同一轮验稿。
            submissions++;
            let feedback: string;
            try {
                const raw = tool ? tool.args.timeline_json : response;
                const parsed = parseResponse(typeof raw === 'string' ? raw : JSON.stringify(raw));
                const draft = reviewDraft(parsed, cast!, music, timeline.blocks, target, isNews, stationId === 'talk');
                if (!draft.issues.length) return draft;
                if (!best || draft.issues.length < best.issues.length ||
                    (draft.issues.length === best.issues.length && draft.chars > best.chars)) best = draft;
                feedback = draft.issues.join(' ');
            } catch (error) {
                feedback = String(error);
            }
            radioMonitor.log('WRITER', '退稿修订 · ' + feedback, 'warn');
            if (submissions >= (best ? 2 : AGENT.MAX_PARSE_RETRIES)) break;
            messages.push({ role: 'user', content: feedback + ' 保留本期题目与可用情节，只重交本次要求的完整 JSON。' });
        }
        return best;
    }

    private async callReActAI(messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
        let lastError: Error | null = null;
        for (let attempt = 0; attempt < AGENT.API_RETRY_COUNT; attempt++) {
            try {
                radioMonitor.updateStatus('WRITER', 'BUSY', `Calling AI (attempt ${attempt + 1})...`);
                return await callChatCompletion({
                    messages: [...messages],
                    temperature: 0.8,
                    maxOutputTokens: AGENT.MAX_OUTPUT_TOKENS,
                    signal,
                    forceProxy: true,
                });
            } catch (error) {
                lastError = error as Error;
                if (lastError.name === 'AbortError' || signal?.aborted) {
                    throw lastError;
                }
                radioMonitor.log('WRITER', `API call failed (attempt ${attempt + 1}): ${error}`, 'warn');

                if (attempt < AGENT.API_RETRY_COUNT - 1) {
                    const delay = AGENT.API_RETRY_BASE_DELAY * Math.pow(2, attempt);
                    radioMonitor.log('WRITER', `Retrying in ${delay}ms...`, 'info');
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
        }

        throw lastError || new Error('API call failed after retries');
    }

    /**
     * 解析工具调用 - 支持嵌套 JSON
     */
    private parseToolCall(response: string): { name: string; args: Record<string, unknown> } | null {
        // 尝试找到 {"tool": ...} 结构
        const toolIndex = response.indexOf('"tool"');
        if (toolIndex === -1) return null;

        // 找到包含 tool 的 JSON 对象的起始位置
        const startIndex = response.lastIndexOf('{', toolIndex);
        if (startIndex === -1) return null;

        // 使用括号计数找到完整的 JSON 对象
        let braceCount = 0;
        let endIndex = startIndex;
        let inString = false;
        let escapeNext = false;

        for (let i = startIndex; i < response.length; i++) {
            const char = response[i];

            if (escapeNext) {
                escapeNext = false;
                continue;
            }

            if (char === '\\') {
                escapeNext = true;
                continue;
            }

            if (char === '"') {
                inString = !inString;
                continue;
            }

            if (!inString) {
                if (char === '{') braceCount++;
                if (char === '}') {
                    braceCount--;
                    if (braceCount === 0) {
                        endIndex = i + 1;
                        break;
                    }
                }
            }
        }

        if (braceCount !== 0) return null;

        const jsonStr = response.slice(startIndex, endIndex);

        try {
            const parsed = JSON.parse(jsonStr);
            if (parsed.tool && parsed.args) {
                return {
                    name: parsed.tool,
                    args: parsed.args
                };
            }
        } catch {
            // JSON 解析失败
        }

        return null;
    }


}

export const writerAgent = new WriterAgent();
