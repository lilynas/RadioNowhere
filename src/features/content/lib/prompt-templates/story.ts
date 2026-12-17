import { PromptTemplateContext, getBasePrompt } from './base';

export function getStoryPrompt(context: PromptTemplateContext): string {
    const styles: Partial<Record<PromptTemplateContext['showType'], string>> = {
        mystery: '从一处对不上的细节开始。每冒出一条新线索，就让搭档试一次普通解释，结尾留一处解释不了的地方。',
        science: '挑一个可以当场检验的直觉，先预测，接着用具体例子检验，最后说明这个解释的边界。',
        history: '选一个人在当时面对的具体选择，先说他当时知道什么，再揭晓后来发生什么。分清史实与猜测。',
        drama: '每个角色都想从对方那里得到一件具体的东西。冲突由行动和对白呈现，旁白只交代听不出来的变化。',
    };
    const style = styles[context.showType] || '从一个动作讲起。中段补上前面故意漏掉的细节，让人重新理解那个人的动机。最后停在一个画面上。';
    return getBasePrompt({ ...context, extraSections: [...(context.extraSections || []), style] });
}
