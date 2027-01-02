import type { DayCountRow, NumberCountRow } from '../row/analysis';

// 仪表盘组合总量、趋势和发件人分布。
export interface AnalysisVo {
	numberCount: NumberCountRow;
	userDayCount: DayCountRow[];
	receiveRatio: { nameRatio: { name: string; total: number }[] };
	emailDayCount: { receiveDayCount: DayCountRow[]; sendDayCount: DayCountRow[] };
	daySendTotal: number;
	// fork 附件存储与邮箱容量（免费额度上限，未知为 null）
	storage: { type: string; limitBytes: number | null };
	mailbox: { limitBytes: number };
}
