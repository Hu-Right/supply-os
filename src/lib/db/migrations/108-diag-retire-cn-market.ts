/**
 * 迁移 108 · 诊断目标市场剥离中国侧
 *
 * @module lib/db/migrations/108-diag-retire-cn-market
 * @description 2026-12-11 用户拍板（ADR-0028）：`CN` 不再是诊断的目标市场。
 *              背景：目标市场选项由认证字典的 `scope` 全量去重派生，2026-11-26 对齐
 *              150 条字典时把 `CN` 一起带了进来；中国侧证书（CCC/CQC/NMPA/
 *              ORGANIC-CN/GJB9001）实际来自旧 CRM 存量与「华测能力对齐」的预埋条目，
 *              再被 `57b6fa49` 全量启用转正，没有任何真实标讯/订单要求支撑。
 *
 *              本迁移只做两件事：
 *              1. 停用 `market_scope` 的 CN 行（**不物理删除**，留作审计与历史回读）；
 *              2. 清空 `scope` 含 CN 的证书的 `requirement_kind`——先让它们退出
 *                 「市场要求」角色；条目本身由紧随其后的迁移 109 从字典物理删除
 *                 （能力档案下拉与采购方证书选择器都不再出现）。
 *
 *              代码侧同步：`QUAL_MARKET_SCOPES` 去掉 CN、提交白名单随之收紧、
 *              `normalizeTargetMarkets` 丢弃历史 CN、表单回显/提交前过滤。
 *              幂等：两条 UPDATE 重复执行无副作用。
 */
import type { Pool } from "mysql2/promise";
import type { Migration } from "./runner";

export const migration: Migration = {
  version: 108,
  name: "diag_retire_cn_market",
  async up(dbPool: Pool): Promise<void> {
    // 1) 目标市场字典：CN 停用。行保留（历史报告/审计还能查到当时为何有这一项）。
    await dbPool.query("UPDATE market_scope SET is_active = 0 WHERE code = 'CN'");

    // 2) 中国侧证书退出「市场要求」角色。scope 可能是逗号多值（如 "CN,global"），
    //    用 FIND_IN_SET 精确匹配码而不是 LIKE '%CN%'（后者会误伤含 CN 子串的码）。
    await dbPool.query(
      `UPDATE supplier_certifications
          SET requirement_kind = NULL
        WHERE requirement_kind IS NOT NULL
          AND FIND_IN_SET('CN', REPLACE(UPPER(scope), ' ', '')) > 0`,
    );
  },
};
