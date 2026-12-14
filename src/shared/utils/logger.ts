/**
 * 轻量分级日志工具
 * 生产环境下自动静默 debug 输出，重要日志统一带模块前缀
 */

const isDev = process.env.NODE_ENV !== 'production';

export const logger = {
    debug(scope: string, ...args: unknown[]): void {
        if (isDev) {
            console.debug(`[${scope}]`, ...args);
        }
    },
    info(scope: string, ...args: unknown[]): void {
        console.info(`[${scope}]`, ...args);
    },
    warn(scope: string, ...args: unknown[]): void {
        console.warn(`[${scope}]`, ...args);
    },
    error(scope: string, ...args: unknown[]): void {
        console.error(`[${scope}]`, ...args);
    },
};
