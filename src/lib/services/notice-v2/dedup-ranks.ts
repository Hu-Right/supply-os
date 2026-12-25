/**
 * 跨平台去重的平台等级表(主从选举用)——**按平台 id 键**（ID 唯一口径）。
 *
 * 权威源:云库 notice 表。同一标讯(同国 + 同买方实体 + 同标题)在多平台各有副本时,
 * 按平台角色选主行,规则见 scripts/tools/notice-dedup-backfill.ts:
 *   ORDER BY rank ASC, COALESCE(published_at, first_fetched_at) ASC, id ASC → 第一为主行
 *
 * 等级:1=国家官方门户(买方直接维护,内容最全/变更最及时/免费)
 *      2=多边转载平台(TED/UNGM 等,本身官方但内容是转载)
 *      3=商业聚合器(merx/mercell 等,常付费墙、更新滞后)
 * 未列入的平台默认 2(中性)。id 由旧站码表经 platform_old + tmp_id_map 解析而来
 * (2026-12-25 平台 ID 重排后站码退役)。开发银行类(adb/aiib/isdb/worldbank)虽是
 * 多国平台,但银行即买方、门户即官方发布源,实际数据中不与国家门户重复,暂不入表。
 */

export const PLATFORM_DEDUP_RANK: Record<number, number> = {
  // 档 1:国家官方门户
  163: 1, // canadabuys
  173: 1, // boamp
  197: 1, // tenderned
  119: 1, // philgeps
  5: 1, // brazil_pncp
  184: 1, // italy_procurement
  172: 1, // finland hilma
  28: 1, // etenders_gov_ie
  157: 1, // bda
  129: 1, // taiwan_pcc
  180: 1, // croatia_eojn
  170: 1, // spain_pcsp
  33: 1, // mtender_gov_md
  200: 1, // ezamowienia
  // 档 2:多边转载平台
  145: 2, // ted
  148: 2, // ungm
  // 档 3:商业聚合器
  88: 3, // merx
  150: 3, // mercell
  160: 3, // bll_br
  162: 3, // pcp_brazil
  146: 3, // tendersaccesshubcom
};

export function platformDedupRank(platformId: number | null | undefined): number {
  return PLATFORM_DEDUP_RANK[Number(platformId ?? 0)] ?? 2;
}
