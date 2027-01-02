import { db, env, kv } from '../hono/context';
import type { AnalysisDto } from '../entity/dto/analysis';
import type { DayCountRow } from '../entity/row/analysis';
import type { AnalysisVo } from '../entity/vo/analysis';
import analysisDao from '../dao/analysis-dao';
import email from '../entity/email';
import { desc, count, eq, and, ne, isNotNull } from 'drizzle-orm';
import { emailConst } from '../const/entity-const';
import kvConst from '../const/kv-const';
import dayjs from 'dayjs';
import { toUtc } from '../utils/date-uitil';
import r2Service from './r2-service';
import settingService from './setting-service';

// 邮件和用户统计。

// fork 在上游 AnalysisVo 上多带附件存储与邮箱容量（前端分析页在用）；
// entity/vo/analysis.ts 未同步前先在本地扩展，numberCount 亦为扩展行。
export type AnalysisVoExt = Omit<AnalysisVo, 'numberCount'> & {
	numberCount: Awaited<ReturnType<typeof analysisDao.numberCount>>;
	storage: { type: string; limitBytes: number | null };
	mailbox: { limitBytes: number };
};

const analysisService = {

	// 读取统计图表。
	async echarts(params: AnalysisDto): Promise<AnalysisVoExt> {
		if (!this.analysisCacheEnabled()) {
			return await this.queryEcharts(params);
		}

		const cacheKey = this.echartsCacheKey(params);
		const cache = await kv().get<AnalysisVoExt>(cacheKey, { type: 'json' });

		if (cache) {
			return cache;
		}

		return await this.refreshEchartsCacheByKey(cacheKey);
	},

	// 刷新指定时区的图表缓存。
	async refreshEchartsCacheByKey(cacheKey: string): Promise<AnalysisVoExt> {
		const params = this.echartsParamsByCacheKey(cacheKey);
		const data = await this.queryEcharts(params);
		await kv().put(cacheKey, JSON.stringify(data));
		return data;
	},

	// 刷新所有已缓存的时区。
	async refreshEchartsCache(): Promise<void> {
		if (!this.analysisCacheEnabled()) {
			return;
		}

		const { keys } = await kv().list({ prefix: kvConst.ANALYSIS_ECHARTS });

		await Promise.all(keys.map((key: { name: string }) => this.refreshEchartsCacheByKey(key.name)));
	},

	// 汇总图表数据。
	async queryEcharts(params: AnalysisDto): Promise<AnalysisVoExt> {

		const { timeZone = 'UTC' } = params;

		let utcDate = toUtc().startOf('day');

		let localDate = utcDate.tz(timeZone);

		utcDate = dayjs(utcDate.format('YYYY-MM-DD HH:mm:ss'))

		localDate = dayjs(localDate.format('YYYY-MM-DD HH:mm:ss'))

		//获取时差
		const diffHours = localDate.diff(utcDate, 'hour',true);


		const [
			numberCount,
			nameRatio,
			userDayCountRaw,
			receiveDayCountRaw,
			sendDayCountRaw,
			daySendTotalRaw,
			storageType,
			settingData
		] = await Promise.all([
			analysisDao.numberCount(),

			db()
				.select({ name: email.name, total: count() })
				.from(email)
				.where(and(eq(email.type, emailConst.type.RECEIVE), isNotNull(email.name),ne(email.name,'noreply'), ne(email.name,'')))
				.groupBy(email.name)
				.orderBy(desc(count()))
				.limit(6),


			analysisDao.userDayCount(diffHours),
			analysisDao.receiveDayCount(diffHours),
			analysisDao.sendDayCount(diffHours),

			kv().get(kvConst.SEND_DAY_COUNT + dayjs().format('YYYY-MM-DD')),

			r2Service.storageType(),

			settingService.query(),
		]);


		const userDayCount = this.filterEmptyDay(userDayCountRaw, timeZone);
		const receiveDayCount = this.filterEmptyDay(receiveDayCountRaw, timeZone);
		const sendDayCount = this.filterEmptyDay(sendDayCountRaw, timeZone);

		const daySendTotal = daySendTotalRaw || 0;

		//附件存储免费额度：R2 10GB，KV 1GB，B2（S3）10GB，其他 S3 未知上限
		// endpoint 打包后在 setting.attStorage 对象里，不能直接读 settingData.endpoint（已是 undefined）
		const s3Endpoint = settingService.attStorage(settingData).endpoint || '';
		const storageLimitBytes = storageType === 'R2' ? 10 * 1024 * 1024 * 1024
			: storageType === 'KV' ? 1024 * 1024 * 1024
			: (storageType === 'S3' && (s3Endpoint.includes('backblazeb2.com') || s3Endpoint.includes('r2.cloudflarestorage.com'))) ? 10 * 1024 * 1024 * 1024 : null;

		return {
			numberCount,
			storage: {
				type: storageType,
				limitBytes: storageLimitBytes
			},
			// 邮箱容量：D1 数据库总大小，免费版单库上限 500MB
			mailbox: {
				limitBytes: 500 * 1024 * 1024
			},
			userDayCount,
			receiveRatio: {
				nameRatio: nameRatio.map(row => ({ ...row, name: row.name ?? '' }))
			},
			emailDayCount: {
				receiveDayCount,
				sendDayCount
			},
			daySendTotal: Number(daySendTotal)
		};
	},

	// 补齐没有记录的日期。
	filterEmptyDay(data: DayCountRow[], timeZone: string): DayCountRow[] {
		const today = toUtc().tz(timeZone).subtract(1, 'day');
		const previousDays = Array.from({ length: 15 }, (_, i) => {
			return today.subtract(i, 'day').format('YYYY-MM-DD');
		}).reverse();

		return  previousDays.map(day => {
			const index = data.findIndex(item => item.date === day)
			const total = index > - 1 ? data[index].total : 0
			return {date: day,total}
		})

	},

	// 按时区生成缓存键。
	echartsCacheKey(params: AnalysisDto = {}): string {
		return kvConst.ANALYSIS_ECHARTS + encodeURIComponent(params.timeZone || 'UTC');
	},

	// 从缓存键还原时区。
	echartsParamsByCacheKey(cacheKey: string): AnalysisDto {
		return {
			timeZone: decodeURIComponent(cacheKey.replace(kvConst.ANALYSIS_ECHARTS, ''))
		};
	},

	// 检查统计缓存开关。
	analysisCacheEnabled(): boolean {
		return env().analysis_cache === true || env().analysis_cache === 'true';
	}
}

export default  analysisService
