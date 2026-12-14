/**
 * Real-World Clock - 真实时间、星期情绪、节假日与节气计算（纯本地零成本）
 */

export interface RealClockInfo {
    dateStr: string;
    timeStr: string;
    hour: number;
    dayOfWeek: number; // 0=周日, 1=周一...
    weekdayLabel: string;
    weekdayMood: string;
    holiday: string | null;
}

// 2026-2027 主要中外节日与节气（MM-DD 或 YYYY-MM-DD）
const FIXED_HOLIDAYS: Record<string, string> = {
    '01-01': '元旦',
    '02-14': '情人节',
    '03-08': '妇女节',
    '04-04': '清明节',
    '04-05': '清明节',
    '05-01': '劳动节',
    '06-01': '儿童节',
    '09-10': '教师节',
    '10-01': '国庆节',
    '10-31': '万圣夜',
    '12-21': '冬至',
    '12-22': '冬至',
    '12-24': '平安夜',
    '12-25': '圣诞节',
    '12-31': '跨年夜',
};

const LUNAR_DATES_2026_2027: Record<string, string> = {
    '2026-02-16': '除夕',
    '2026-02-17': '春节',
    '2026-03-03': '元宵节',
    '2026-06-19': '端午节',
    '2026-08-19': '七夕节',
    '2026-09-25': '中秋节',
    '2026-10-18': '重阳节',
    '2027-02-05': '除夕',
    '2027-02-06': '春节',
    '2027-02-20': '元宵节',
    '2027-06-09': '端午节',
    '2027-09-15': '中秋节',
};

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function getHolidayLabel(date: Date): string | null {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const full = `${y}-${m}-${d}`;
    const md = `${m}-${d}`;
    return LUNAR_DATES_2026_2027[full] || FIXED_HOLIDAYS[md] || null;
}

export function getWeekdayMood(dayOfWeek: number, hour: number): string {
    if (dayOfWeek === 1) {
        return hour < 12 ? '周一开工日，节奏提神打气' : '周一忙碌中，需要轻松减压';
    }
    if (dayOfWeek === 5) {
        return hour >= 16 ? '周五傍晚 TGIF 周末预热，气氛轻快兴奋' : '周五临近周末，心情明快';
    }
    if (dayOfWeek === 6) {
        return '周六假日模式，松弛自在';
    }
    if (dayOfWeek === 0) {
        return hour >= 19 ? '周日晚间，带着一点周末尾声的温柔怀旧' : '周日慵懒午后，慢节奏放松';
    }
    if (dayOfWeek === 3) {
        return '周三工作周中段，适合充能调剂';
    }
    return '工作日日常节奏，专注而有序';
}

export function getRealClockInfo(now: Date = new Date()): RealClockInfo {
    const hour = now.getHours();
    const dayOfWeek = now.getDay();
    const dateStr = now.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
    });
    const timeStr = now.toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });

    return {
        dateStr,
        timeStr,
        hour,
        dayOfWeek,
        weekdayLabel: WEEKDAY_NAMES[dayOfWeek],
        weekdayMood: getWeekdayMood(dayOfWeek, hour),
        holiday: getHolidayLabel(now),
    };
}
