import { PromptTemplateContext, getBasePrompt } from './base';

export function getEntertainmentPrompt(context: PromptTemplateContext): string {
    const style = '当场玩一个跟本期题目有关的小游戏。先让人下注，再添一条会让人犹豫的条件，最后让输的人自己找台阶。不能代听众编造投票结果。';
    return getBasePrompt({ ...context, extraSections: [...(context.extraSections || []), style] });
}
