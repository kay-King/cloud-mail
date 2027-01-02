// vendored SortableJS（src/assets/sortable.esm.js，不改源码）的类型声明：
// tsconfig paths 把该 import 指到这里，避免 checkJs 深入第三方打包产物；
// 运行时仍由 vite 别名解析到原文件。
interface SortableOptions {
  animation?: number;
  handle?: string;
  delay?: number;
  delayOnTouchOnly?: boolean;
  ghostClass?: string;
  chosenClass?: string;
  dragClass?: string;
  onEnd?: (event: { oldIndex?: number; newIndex?: number }) => void;
}
declare class Sortable {
  constructor(element: HTMLElement, options?: SortableOptions);
  destroy(): void;
}
export default Sortable;
