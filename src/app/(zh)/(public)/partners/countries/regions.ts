/**
 * 国家 / 地区 → 大洲归属（国家代理名录按大洲浏览用）
 *
 * 口径与首页地图同源：Natural Earth Admin-0 的 CONTINENT。两处人工修正：
 *  - 地图上取不到形状的 13 个地区（法属圭亚那、直布罗陀、斯瓦尔巴等）按通行归属手填；
 *  - Natural Earth 把部分小岛归为「Seven seas」，其中有人常住的并入邻近大洲
 *    （马尔代夫 → 亚洲，毛里求斯 / 塞舌尔 / 圣赫勒拿 → 非洲），其余与南极地区一并归入 other。
 */
export type RegionKey = "asia" | "europe" | "africa" | "north-america" | "south-america" | "oceania" | "other";

export const REGION_ORDER: readonly RegionKey[] = [
  "asia",
  "europe",
  "africa",
  "north-america",
  "south-america",
  "oceania",
  "other",
];

const REGION_GROUPS: Record<RegionKey, string> = {
  asia: "AE AF AM AZ BD BH BN BT CC CN CX CY GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MY MV NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE",
  europe: "AD AL AT AX BA BE BG BY CH CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK",
  africa: "AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RE RW SC SD SH SL SN SO SS ST SZ TD TG TN TZ UG YT ZA ZM ZW",
  "north-america": "AG AI AW BB BL BM BQ BS BZ CA CR CU CW DM DO GD GL GP GT HN HT JM KN KY LC MF MQ MS MX NI PA PM PR SV SX TC TT US VC VG VI",
  "south-america": "AR BO BR CL CO EC FK GF GY PE PY SR UY VE",
  oceania: "AS AU CK FJ FM GU KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV UM VU WF WS",
  other: "AQ BV GS HM IO TF",
};

export const REGION_BY_COUNTRY: Readonly<Record<string, RegionKey>> = Object.fromEntries(
  REGION_ORDER.flatMap((region) => REGION_GROUPS[region].split(" ").map((code) => [code, region])),
);

export function regionOf(code: string): RegionKey {
  return REGION_BY_COUNTRY[code.toUpperCase()] ?? "other";
}
