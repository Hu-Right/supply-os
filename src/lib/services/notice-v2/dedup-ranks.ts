/**
 * 跨平台去重的平台等级表(主从选举用)
 *
 * 权威源:云库 notice 表。同一标讯(同国 + 同买方实体 + 同标题)在多平台各有副本时,
 * 按平台角色选主行,规则见 scripts/tools/notice-dedup-backfill.ts:
 *   ORDER BY rank ASC, COALESCE(published_at, first_fetched_at) ASC, id ASC → 第一为主行
 *
 * 等级:1=国家官方门户(买方直接维护,内容最全/变更最及时/免费)
 *      2=多边转载平台(TED/UNGM 等,本身官方但内容是转载)
 *      3=商业聚合器(merx/mercell 等,常付费墙、更新滞后)
 * 未列入的平台默认 2(中性)。开发银行类(adb/aiib/isdb/worldbank)虽是多国平台,
 * 但银行即买方、门户即官方发布源,实际数据中不与国家门户重复,暂不入表。
 */

export const PLATFORM_DEDUP_RANK: Record<string, number> = {
  // 档 1:国家官方门户
  canadabuys: 1,
  boamp: 1,
  tenderned: 1,
  philgeps: 1,
  brazil_pncp: 1,
  italy_procurement: 1,
  finland_procurement: 1,
  etenders_gov_ie: 1,
  bda: 1,
  taiwan_pcc: 1,
  croatia_eojn: 1,
  spain_pcsp: 1,
  mtender_gov_md: 1,
  ezamowienia: 1,
  // 档 2:多边转载平台
  ted: 2,
  ungm: 2,
  // 档 3:商业聚合器
  merx: 3,
  mercell: 3,
  bll_br: 3,
  pcp_brazil: 3,
  tendersaccesshubcom: 3,
};

export function platformDedupRank(code: string | null | undefined): number {
  const r = PLATFORM_DEDUP_RANK[String(code ?? "").trim()];
  return r ?? 2;
}
