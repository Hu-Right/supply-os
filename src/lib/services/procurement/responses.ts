/**
 * 采购需求 · 供应商响应（RFQ P0）— 入口 barrel
 *
 * @module lib/services/procurement/responses
 * @description 实现已按职责拆到：
 *              - ./responses-shared（回执、行读取、访问判定、标讯读取）
 *              - ./responses-supplier（草稿/提交/撤回/附件）
 *              - ./responses-buyer（采购方摘要与比价矩阵）
 *              本文件只做再导出，保持既有导入路径不变。
 */
export * from "./responses-types";
export * from "./responses-shared";
export * from "./responses-supplier";
export * from "./responses-buyer";
export * from "./responses-compliance";
