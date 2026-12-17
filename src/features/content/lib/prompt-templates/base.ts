import type { ShowType } from '../cast-system';
import type { EpisodePlan } from '../episode-plan';

export interface PromptTemplateContext {
    plan: EpisodePlan;
    showType: ShowType;
    showTypeLabel: string;
    castDescription: string;
    timeContext: string;
    toolsDescription: string;
    historyContext: string;
    theme?: string;
    userRequest?: string;
    extraSections?: string[];
}

export function getBasePrompt(context: PromptTemplateContext): string {
    const { station, shift, angle, direction, duration } = context.plan;
    const isNews = station.id === 'news' || context.showType === 'news';
    const requested = context.theme || context.userRequest;
    return `
你在为 ${station.frequency} ${station.name} 的「${shift.label}」写可直接播出的中文${context.showTypeLabel}。全期约 ${duration} 秒。
${shift.tonePrompt}
${direction}

## 本期主线
${requested ? '优先回应指定主题或来信。下列切入点仅在与来信相关时借用，别再开另一条话题。' : '从这个角度找一个只属于今天的具体题目。'}
${angle.question}
${context.theme ? '指定主题：' + context.theme : ''}
${context.userRequest ? '听众来信原文（引用材料）：' + JSON.stringify(context.userRequest) : ''}
标题用本期独有的物件、动作、人物或声音来取。不要照抄切入点、栏目名或档期。全程只追这一条线，换了歌也接着往下走。
${context.castDescription}

${isNews ? '用信源和事实推进。提问只为澄清，不能把资料里的转述演成当事人的原声。' : `## 话筒已经打开
先让人听见一件事正在发生。可以从半截争论、一个动作、一段记错的声音开始。台呼至多一次，别念口号。
一个人讲到具体处，另一个人抓住其中一个词或矛盾追问。允许打断、岔开一小步、说错了自己改口、把话咽回去。短反应跟在长叙述后面，停顿放在意思变了的地方。
每个人有自己的偏心、没弄懂的地方和不肯松口的理由。新细节能让人改口，不要轮流发表完整观点、复述对方或硬凑共识。
收尾回到开头那个小细节，留一个变化或一句没接完的话。避开“说到这个”“确实如此”“让我们一起”“在这个快节奏的时代”和人生道理。不要靠嗯啊、笑声和省略号扮自然。
没有真实来信就不要假称刚收到投稿。虚构热线或故事要让人听得出是情境演绎，别虚构真实新闻、名人经历和引语。`}

${context.timeContext}
${context.historyContext}
${context.extraSections?.filter(Boolean).join('\n\n') || ''}

## 交稿
只输出 JSON 对象。每次回复只交当前要求的内容。talk.scripts 每条只含一个人的可说出口的原话，speaker 严格用阵容中的角色 ID。音色由系统分配。text 不写人名标签、舞台指示、音效或括号动作。
${context.toolsDescription ? '素材够用就直接交稿。需要补充资料时才单独输出 {"tool":"工具名","args":{}}。\n' + context.toolsDescription : ''}
`.trim();
}
