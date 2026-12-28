import email from '../entity/email';

// 列表和增量补拉只取邮件头和已保存的摘要，正文和附件由详情接口加载（上游 6df07b0）。
// accountId/folderId/trashTime/isSpam 是 fork 列表判断归属、回收站与垃圾状态要用的列，保留。
export const emailListColumns = {
	accountId: email.accountId,
	folderId: email.folderId,
	emailId: email.emailId,
	sendEmail: email.sendEmail,
	senderEmail: email.senderEmail,
	name: email.name,
	subject: email.subject,
	summary: email.summary,
	code: email.code,
	recipient: email.recipient,
	cc: email.cc,
	toEmail: email.toEmail,
	type: email.type,
	status: email.status,
	message: email.message,
	unread: email.unread,
	createTime: email.createTime,
	isDel: email.isDel,
	isSpam: email.isSpam,
	trashTime: email.trashTime,
};
