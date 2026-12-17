import { PromptTemplateContext, getBasePrompt } from './base';

export function getNewsPrompt(context: PromptTemplateContext): string {
    const style = `## 资讯编辑台
只根据随稿电讯或 fetch_news 返回的真实材料播报。来源不足时减少条数、缩短节目，绝不编造事件、数字、采访和天气。
头 15 秒用短句交代时间、台呼和最多三条头条。选一条最能回应本期问题的新闻展开，再给其余快讯。
每条讲清来源、主体、变化和直接影响。把事实和推测分开，材料没说的就说明尚不清楚。结尾只在有真实天气数据时给一句城市提醒。`;
    return getBasePrompt({ ...context, extraSections: [...(context.extraSections || []), style] });
}
