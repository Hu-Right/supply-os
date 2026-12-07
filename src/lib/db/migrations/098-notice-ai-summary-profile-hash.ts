/**
 * 迁移 098 · AI 摘要缓存增加企业画像指纹
 *
 * @module lib/db/migrations/098-notice-ai-summary-profile-hash
 * @description AI 拆标摘要按 (user_id, notice_id) 缓存，但缓存只存结果、不记录
 *              「生成时用的是哪一版企业画像/诊断」。用户改了企业资料或重做诊断后，
 *              旧摘要仍会命中，导致「详情页建议和我的企业不匹配」。
 *              本列保存生成时的画像指纹（supplier + supplier_diagnosis 全字段 sha256），
 *              读缓存时比对，不一致即视为未命中并重新生成。
 *
 *              幂等：列已存在则跳过。
 */
import type { Pool } from "mysql2/promise";
import { ensureColumn, type Migration } from "./runner";

export const migration: Migration = {
  version: 98,
  name: "notice_ai_summary_profile_hash",
  async up(dbPool: Pool): Promise<void> {
    await ensureColumn(
      dbPool,
      "notice_ai_summaries",
      "profile_hash",
      "profile_hash char(64) DEFAULT NULL COMMENT '生成时企业画像+诊断字段的 sha256 指纹；画像变更后旧摘要失效'",
    );
  },
};
