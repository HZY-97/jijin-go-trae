/**
 * vitest 全局准备。
 *
 * Node 环境没有 DOMParser，而天天基金费率页的解析要用 —— 用 linkedom 补上
 * （linkedom 已经是 devDependency，冒烟测试里用的是同一个做法）。
 */
import { DOMParser } from 'linkedom'

;(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser
