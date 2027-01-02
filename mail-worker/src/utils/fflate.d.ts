// Vendored fflate.js 的最小类型声明（只声明本项目用到的两个函数，js 本体不改）。
export declare function zipSync(
	data: Record<string, Uint8Array>,
	opts?: { level?: number }
): Uint8Array;

export declare function unzipSync(
	data: Uint8Array,
	opts?: unknown
): Record<string, Uint8Array>;
