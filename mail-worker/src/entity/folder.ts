import { sqliteTable, integer, text } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// 自定义文件夹：按邮箱账号分（每个账号各有自己的文件夹，跟 QQ 邮箱一样）；
// 邮件归属用 email.folder_id（0 = 无文件夹，在收件箱里）
export const folder = sqliteTable('folder', {
	folderId: integer('folder_id').primaryKey({ autoIncrement: true }),
	accountId: integer('account_id').notNull(),
	name: text('name').default('').notNull(),
	sort: integer('sort').default(0).notNull(),
	createTime: text('create_time')
		.notNull()
		.default(sql`CURRENT_TIMESTAMP`),
});

export default folder;

export type Folder = typeof folder.$inferSelect;
export type FolderInto = typeof folder.$inferInsert;
