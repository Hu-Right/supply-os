/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
// 公告服务聚合入口：只保留精选逻辑的再导出。
// 详情归一（normalizeNoticeDetailPayload）已随旧服务表退役删除——
// 读侧统一走 services/notice-v2/detail 与 api/notices/[id] 的新主表 DTO。

export {
  findQualifiedOpportunityForNotice,
} from "./featured";
