// D1 的 LIKE 模式上限为 50 字节，首尾两个 % 各占 1 字节，搜索词最多 48 字节（上游 1421679）
export function trimMailSearch(value) {
    const text = (value ?? '').trim()
    const {read} = new TextEncoder().encodeInto(text, new Uint8Array(48))
    return text.slice(0, read).trimEnd()
}
