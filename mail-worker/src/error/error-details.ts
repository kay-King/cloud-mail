// 不 import DrizzleQueryError：本地 node_modules 的 drizzle-orm 还是 0.42（无此导出），
// 部署打包会挂；按 name/constructor 名判断效果一样，新旧版本都兼容。
// 只取第一行，避免把 Drizzle 的 params 和多行邮件正文写入 Workers Logs。

interface ErrorLike {
	name?: string;
	message?: unknown;
	stack?: unknown;
	cause?: unknown;
	constructor?: { name?: string };
}

function asErrorLike(error: unknown): ErrorLike | undefined {
	return error && typeof error === 'object' ? error as ErrorLike : undefined;
}

function safeMessage(error: unknown): string | undefined {
	const message = typeof error === 'string' ? error : asErrorLike(error)?.message;
	if (typeof message !== 'string') return undefined;
	return message.split(/[\r\n]/, 1)[0]
		.replace(/\b(?:params?|authorization|cookie|password|token|secret|api[_-]?key|subject|body|content|验证码)\s*[:=].*/i, '[redacted]')
		.replace(/https?:\/\/\S+|\S+@\S+|Bearer\s+\S+|[\w-]{32,}/gi, '[redacted]')
		.replace(/'(?:''|[^'])*'/g, "'?'")
		.slice(0, 1024);
}

export interface ErrorDetails {
	name: string;
	message: string;
	cause: string | undefined;
	rootCause: string | undefined;
	stack: string | undefined;
}

export function errorDetails(error: unknown): ErrorDetails {
	const err = asErrorLike(error);
	// stack 的异常正文也可能包含 SQL 参数，只保留带源码位置的调用帧。
	const stack = typeof err?.stack === 'string' ? err.stack.split('\n')
		.filter(line => /^\s*at (?:async )?(?:[\w.$<>]+ \()?(?:[\w./-]+\.m?js:\d+:\d+\)?|Promise\.all \(index \d+\))\s*$/.test(line))
		.slice(0, 20).join('\n') : undefined;
	return {
		name: (err?.name === 'DrizzleQueryError' || err?.constructor?.name === 'DrizzleQueryError') ? 'DrizzleQueryError' : err?.name || 'Error',
		message: safeMessage(error) || 'Unknown error',
		cause: safeMessage(err?.cause),
		rootCause: safeMessage(asErrorLike(err?.cause)?.cause),
		stack
	};
}
