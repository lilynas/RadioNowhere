import { PromptTemplateContext, getBasePrompt } from './base';

export function getTalkPrompt(context: PromptTemplateContext): string {
    const style = context.showType === 'interview'
        ? '访谈只追一件事。先听经过，追问当时具体做了什么，再拿前面一个说法请对方重新解释。允许对方记不清。'
        : context.showType === 'nighttalk'
            ? '夜话用一条有来龙去脉的经历撑住。搭档先把没听明白的地方问清。不要急着开解、给方法或念晚安文案。'
            : '对谈像熟人的来回拆台。别让一个人一直负责问，另一个人一直负责答。某句调侃如果换到别的话题也成立，就换成只有这两个人才接得住的回应。';
    return getBasePrompt({ ...context, extraSections: [...(context.extraSections || []), style] });
}
