/**
 * 锁定态预览的取数口径：必须保持「单表 + 不取正文」。
 *
 * @description 预览此前复用详情 DTO，会白跑 4 个子查询并把整段正文取回后丢弃。
 *              本测试直接盯 SQL：只允许 `notice` + `platform`，不允许出现
 *              `notice_doc` / `notice_item` / `notice_requirement` / `notice_time_point`
 *              与 `content_orig`。改回去时这条会红。
 */
import { describe, it, expect, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { noticePreviewViewOf } from "@/lib/services/notice-v2/preview";

function fakePool(row: unknown) {
  const query = vi.fn().mockResolvedValue([[row], []]);
  return { pool: { query } as unknown as Pool, query };
}

const row = {
  id: 833290,
  sourceNoticeId: "SRC-2026-1",
  buyerReference: "VNĪ 2026/2-17/AK-66",
  titleOrig: "Purchasing and assembly of lathe machinery",
  titleZh: "车床机械采购与组装",
  procurementType: 2,
  countryCode: "LV",
  buyerNameRaw: "Valsts nekustamie īpašumi",
  buyerNameZh: "拉脱维亚国家房地产公司",
  amountValue: "1000.00",
  amountCurrency: "EUR",
  deadlineAt: 1794902400,
  deadlinePrecision: 2,
  deadlineState: 1,
  deadlineType: 1,
  deadlineTimezone: "Europe/Riga",
  timezoneSource: 1,
  publishedAt: 1792195200,
  isOpportunity: 1,
  platformName: "eis.gov.lv",
};

describe("noticePreviewViewOf", () => {
  it("只查 notice + platform，不查子表也不取正文", async () => {
    const { pool, query } = fakePool(row);
    await noticePreviewViewOf(pool, 833290);

    const sql = String(query.mock.calls[0][0]);
    expect(query).toHaveBeenCalledWith(expect.any(String), [833290]);
    expect(sql).toContain("FROM notice n");
    expect(sql).toContain("LEFT JOIN platform pl");
    expect(sql).not.toMatch(/notice_doc|notice_item|notice_requirement|notice_time_point/);
    expect(sql).not.toContain("content_orig");
  });

  it("映射为卡片契约：布尔值/空附件/空联系人，不夹带内部字段", async () => {
    const { pool } = fakePool(row);
    const preview = await noticePreviewViewOf(pool, 833290);

    expect(preview).toMatchObject({
      id: 833290,
      sourceNoticeId: "SRC-2026-1",
      buyerReference: "VNĪ 2026/2-17/AK-66",
      titleOrig: "Purchasing and assembly of lathe machinery",
      titleZh: "车床机械采购与组装",
      procurementType: 2,
      countryCode: "LV",
      amountValue: "1000.00",
      amountCurrency: "EUR",
      deadlineAt: 1794902400,
      publishedAt: 1792195200,
      isOpportunity: true,
      platformName: "eis.gov.lv",
      attachments: [],
      contacts: null,
    });
    expect(preview).not.toHaveProperty("contentOrig");
    expect(preview).not.toHaveProperty("sourceUrl");
  });

  it("主表查无返回 null", async () => {
    const { pool } = fakePool(undefined);
    await expect(noticePreviewViewOf(pool, 999)).resolves.toBeNull();
  });
});
