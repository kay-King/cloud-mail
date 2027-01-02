import { env } from '../hono/context';
import type { NumberCountRow, DayCountRow } from '../entity/row/analysis';

// fork 在上游汇总行上多带附件存储与 D1 库大小（前端分析页在用）
export type NumberCountRowExt = NumberCountRow & {
	attTotalSize: number;
	attTotalCount: number;
	dbSizeBytes: number;
};

const analysisDao = {
	// 统计口径：回收站（is_del=2）计入已删除，正常只计 is_del=0（fork 口径，与全部邮件页一致）。
	async numberCount(): Promise<NumberCountRowExt> {
		const res = await env().db.prepare(`
            SELECT
				COALESCE(e.receiveTotal, 0) AS receiveTotal,
				COALESCE(e.sendTotal, 0) AS sendTotal,
				COALESCE(e.delReceiveTotal, 0) AS delReceiveTotal,
				COALESCE(e.delSendTotal, 0) AS delSendTotal,
				COALESCE(e.normalReceiveTotal, 0) AS normalReceiveTotal,
				COALESCE(e.normalSendTotal, 0) AS normalSendTotal,
				COALESCE(u.userTotal, 0) AS userTotal,
				COALESCE(u.normalUserTotal, 0) AS normalUserTotal,
				COALESCE(u.delUserTotal, 0) AS delUserTotal,
				COALESCE(a.accountTotal, 0) AS accountTotal,
				COALESCE(a.normalAccountTotal, 0) AS normalAccountTotal,
				COALESCE(a.delAccountTotal, 0) AS delAccountTotal,
				COALESCE(s.attTotalSize, 0) AS attTotalSize,
				COALESCE(s.attTotalCount, 0) AS attTotalCount
            FROM
                (
                    SELECT
                        SUM(CASE WHEN type = 0 THEN 1 ELSE 0 END) AS receiveTotal,
                        SUM(CASE WHEN type = 1 THEN 1 ELSE 0 END) AS sendTotal,
                        SUM(CASE WHEN type = 0 AND is_del = 2 THEN 1 ELSE 0 END) AS delReceiveTotal,
                        SUM(CASE WHEN type = 1 AND is_del = 2 THEN 1 ELSE 0 END) AS delSendTotal,
                        SUM(CASE WHEN type = 0 AND is_del = 0 THEN 1 ELSE 0 END) AS normalReceiveTotal,
                        SUM(CASE WHEN type = 1 AND is_del = 0 THEN 1 ELSE 0 END) AS normalSendTotal
                    FROM
                        email
                ) e
            CROSS JOIN (
                SELECT
                    COUNT(*) AS userTotal,
                    SUM(CASE WHEN is_del = 1 THEN 1 ELSE 0 END) AS delUserTotal,
                    SUM(CASE WHEN is_del = 0 THEN 1 ELSE 0 END) AS normalUserTotal
                FROM
                    user
            ) u
            CROSS JOIN (
                SELECT
                    COUNT(*) AS accountTotal,
                    SUM(CASE WHEN is_del = 1 THEN 1 ELSE 0 END) AS delAccountTotal,
                    SUM(CASE WHEN is_del = 0 THEN 1 ELSE 0 END) AS normalAccountTotal
                FROM
                    account
            ) a
            CROSS JOIN (
                SELECT
                    COALESCE(SUM(size), 0) AS attTotalSize,
                    COUNT(*) AS attTotalCount
                FROM (
                    SELECT key, MAX(size) AS size FROM attachments GROUP BY key
                )
            ) s
        `).all<Omit<NumberCountRowExt, 'dbSizeBytes'>>();
		const row = res.results[0];
		// D1 数据库总大小（邮件 + 元数据 + 索引）：D1 返回的 meta.size_after；
		// 取不到时退回邮件正文大小求和（PRAGMA page_count 在 D1 上无权限）
		let dbSizeBytes = res.meta && typeof res.meta.size_after === 'number' ? res.meta.size_after : 0;
		if (!dbSizeBytes) {
			const fb = await env().db.prepare(`SELECT COALESCE(SUM(LENGTH(CAST(content AS BLOB)) + LENGTH(CAST(text AS BLOB)) + LENGTH(CAST(subject AS BLOB))), 0) AS bytes FROM email`).all<{ bytes: number }>();
			dbSizeBytes = fb.results?.[0]?.bytes || 0;
		}
		return {...row, dbSizeBytes};
	},

	async userDayCount(diffHours: number): Promise<DayCountRow[]> {
		const { tzMod, tzBack } = this.tzModifiers(diffHours);
		const { results } = await env().db.prepare(`
            SELECT
                DATE(create_time, '${tzMod}') AS date,
                COUNT(*) AS total
            FROM
                user
            WHERE
                create_time >= datetime('now', '${tzMod}', 'start of day', '-15 days', '${tzBack}')
                AND create_time < datetime('now', '${tzMod}', 'start of day', '${tzBack}')
            GROUP BY
                DATE(create_time, '${tzMod}')
            ORDER BY
                date ASC
        `).all<DayCountRow>();
		return results;
	},

	async receiveDayCount(diffHours: number): Promise<DayCountRow[]> {
		const { tzMod, tzBack } = this.tzModifiers(diffHours);
		const { results } = await env().db.prepare(`
            SELECT
                DATE(create_time, '${tzMod}') AS date,
                COUNT(*) AS total
            FROM
                email
            WHERE
                type = 0
                AND create_time >= datetime('now', '${tzMod}', 'start of day', '-15 days', '${tzBack}')
                AND create_time < datetime('now', '${tzMod}', 'start of day', '${tzBack}')
            GROUP BY
                DATE(create_time, '${tzMod}')
            ORDER BY
                date ASC
        `).all<DayCountRow>();
		return results;
	},

	async sendDayCount(diffHours: number): Promise<DayCountRow[]> {
		const { tzMod, tzBack } = this.tzModifiers(diffHours);
		const { results } = await env().db.prepare(`
            SELECT
                DATE(create_time, '${tzMod}') AS date,
                COUNT(*) AS total
            FROM
                email
            WHERE
                type = 1
                AND create_time >= datetime('now', '${tzMod}', 'start of day', '-15 days', '${tzBack}')
                AND create_time < datetime('now', '${tzMod}', 'start of day', '${tzBack}')
            GROUP BY
                DATE(create_time, '${tzMod}')
            ORDER BY
                date ASC
        `).all<DayCountRow>();
		return results;
	},

	tzModifiers(diffHours: number) {
		const tzMod = diffHours >= 0 ? `+${diffHours} hours` : `${diffHours} hours`;
		const tzBack = (-diffHours) >= 0 ? `+${-diffHours} hours` : `${-diffHours} hours`;
		return { tzMod, tzBack };
	}

};

export default analysisDao;
