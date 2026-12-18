/**
 * 搜索同步模块 — 统一导出（宽表退役后）
 *
 * @module server/services/search-sync
 * @description 2026-11-28 宽表退役：本域只剩「notice 主表 → Meili 索引」的同步；
 *              平台对账器已随旧 notice_public 平台写入口退役（2026-12-03），无导出。
 */

// Meili 索引同步层（#8：自顶层 searchSync.ts 迁入，统一域名消除混淆）
export { startSearchSync } from "./meili-index-sync";
export type { SyncOptions } from "./meili-index-sync";
