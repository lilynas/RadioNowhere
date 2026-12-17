import { PromptTemplateContext, getBasePrompt } from './base';

export function getMusicPrompt(context: PromptTemplateContext): string {
    const style = `选曲要有顺序。先用最容易听出来的一首把问题摆明，接着换一个角度，挑一首让先前判断站不住的，最后回到最初那个声音。
每首之前说清为什么现在想放它，歌后先接上刚才的悬念。串场可以是争论、一次小实验或一段个人联想。别首首套同一句报幕，也别把子流派标签当成某首录音的事实。`;
    return getBasePrompt({ ...context, extraSections: [...(context.extraSections || []), style] });
}
