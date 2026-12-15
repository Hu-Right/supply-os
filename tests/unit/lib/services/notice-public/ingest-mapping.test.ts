import { describe, it, expect, vi, afterEach } from "vitest";
import {
  noticeValues,
  simplifiedChineseText,
  toSimplifiedZh,
  watermarkPrefix,
  NOTICE_INSERT_COLS,
  NOTICE_UPDATE_COLS,
  type PreparedNotice,
} from "@/lib/services/notice-public/ingest-mapping";

/**
 * 「今日新增」口径护栏（2026-12-09）
 *
 * /api/notices/stats 的 todayNew 直接 COUNT `notice.first_fetched_at`。
 * 三处写入方（本文件、procurement/projection.ts、采集器 data_collection/pipeline/projection.py）
 * 必须都写「入库时刻」。本文件是 supply-os 侧的守门人：
 * 谁把源站水位 / 发布时间写回 first_fetched_at，这里立刻失败。
 */
const NOW = 1_796_700_000; // 固定时钟，避免边界抖动

function prepared(patch: Record<string, unknown> = {}): PreparedNotice {
  const byCol = new Map<string, unknown>([
    ["notice_id", "T-1"],
    ["title", "测试公告"],
    ["updated_at", NOW - 86_400 * 30], // 源站 30 天前更新过
    ...Object.entries(patch),
  ]);
  return { oldId: 1, byCol };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("noticeValues — 首次入库口径", () => {
  it("first_fetched_at / last_fetched_at 写入库时刻，不写源站时间", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    const row = noticeValues(prepared(), 12);

    expect(row.first_fetched_at).toBe(NOW);
    expect(row.last_fetched_at).toBe(NOW);
    // 关键回归：源站时间绝不能落到 first_fetched_at（旧实现就是这里写错）
    expect(row.first_fetched_at).not.toBe(NOW - 86_400 * 30);
  });

  it("源站时间改记到 source_updated_at", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    const row = noticeValues(prepared(), 12);

    expect(row.source_updated_at).toBe(NOW - 86_400 * 30);
  });

  it("源站时间是脏值（YYYYMMDDHHMMSS 形态）时写 NULL，不写脏值", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    const row = noticeValues(prepared({ updated_at: 20_261_030_012_753 }), 12);

    expect(row.source_updated_at).toBeNull();
    expect(row.first_fetched_at).toBe(NOW); // 入库时刻不受脏值影响
  });

  it("源站时间缺失 / 超范围时写 NULL", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW * 1000);

    expect(noticeValues(prepared({ updated_at: undefined }), 12).source_updated_at).toBeNull();
    expect(noticeValues(prepared({ updated_at: 4_102_444_801 }), 12).source_updated_at).toBeNull();
  });
});

describe("notice 列清单", () => {
  it("首次入库时刻只在 INSERT 列表里，更新列表不得覆盖", () => {
    expect(NOTICE_INSERT_COLS).toContain("first_fetched_at");
    expect(NOTICE_UPDATE_COLS).not.toContain("first_fetched_at");
  });

  it("source_updated_at 两边都要写（新增时落值、重抓时刷新）", () => {
    expect(NOTICE_INSERT_COLS).toContain("source_updated_at");
    expect(NOTICE_UPDATE_COLS).toContain("source_updated_at");
  });

  /**
   * 商机=精选是云端运营标记：
   *   - 后台抽取确认会置 1、后台公告管理的商机/精选开关可手工 0/1、
   *     删除生效批次会置回 0；
   *   - notice-ingest 的 is_opportunity 来自旧商机关系 converted_opp_id，
   *     若放在 UPDATE 列表里，内网源行一更新就会把云端已确认/已标记的商机重算回 0/1。
   * 新行仍按旧商机关系种值（INSERT 保留该列），已有行由云端拥有、重抓不覆盖。
   */
  it("商机/精选标记 is_opportunity 只在新增时按旧关系种值，重抓不得覆盖", () => {
    expect(NOTICE_INSERT_COLS).toContain("is_opportunity");
    expect(NOTICE_UPDATE_COLS).not.toContain("is_opportunity");
  });
});

/**
 * 中文文本入库即转简体（2026-12-10 数据质量口径）
 *
 * 台/港/澳等中文原文公告以繁体采集，入库映射层统一 t2s——所有展示面
 * （列表/详情/首页/检索）无需转换逻辑即是简体，重复采集不会回退繁体。
 */
describe("noticeValues — 中文入库即转简体", () => {
  it("繁体标题/正文/买家名入库即转简体", () => {
    const row = noticeValues(prepared({
      title: "信義國小籃球場整建工程",
      description: "臺灣電力股份有限公司辦理公開招標",
      buyer_name: "屏東縣政府環境保護局",
      country_code: "TW",
    }), 12);

    expect(row.title_orig).toBe("信义国小篮球场整建工程");
    expect(row.content_orig).toBe("台湾电力股份有限公司办理公开招标");
    expect(row.buyer_name_raw).toBe("屏东县政府环境保护局");
  });

  it("中文派生列（title_cn/buyer_name_cn）同样转简体", () => {
    const row = noticeValues(prepared({
      title: "Tender for lighting equipment",
      title_cn: "資訊作業整合平臺暨附屬設施",
      buyer_name: "Hualien County Government",
      buyer_name_cn: "花蓮縣政府環境保護局",
      country_code: "TW",
    }), 12);

    expect(row.title_zh).toBe("资讯作业整合平台暨附属设施");
    expect(row.buyer_name_zh).toBe("花莲县政府环境保护局");
  });

  it("英文原文不受影响，简体输入幂等", () => {
    const row = noticeValues(prepared({
      title: "Bridge construction works",
      description: "The project includes road maintenance.",
      buyer_name: "Ministry of Transportation",
      country_code: "US",
    }), 12);

    expect(row.title_orig).toBe("Bridge construction works");
    expect(row.content_orig).toBe("The project includes road maintenance.");
    expect(row.buyer_name_raw).toBe("Ministry of Transportation");
  });

  it("JP/KR 行不转（t2s 会改日/韩汉字字形：岡→冈、鉄→铁）", () => {
    const jp = noticeValues(prepared({
      title: "福岡市地下鉄駅舎改良工事",
      country_code: "JP",
    }), 12);
    expect(jp.title_orig).toBe("福岡市地下鉄駅舎改良工事");

    const kr = noticeValues(prepared({
      title: "부산시 항만 시설 공사",
      country_code: "KR",
    }), 12);
    expect(kr.title_orig).toBe("부산시 항만 시설 공사");
  });
});

describe("toSimplifiedZh — 独立转换函数", () => {
  it("繁体转简体、非中文原样返回", () => {
    expect(toSimplifiedZh("信義國小籃球場整建工程", "TW")).toBe("信义国小篮球场整建工程");
    expect(toSimplifiedZh("Bridge construction", "US")).toBe("Bridge construction");
    expect(toSimplifiedZh("", "TW")).toBe("");
  });

  it("JP/KR 按国家代码跳过（大小写不敏感）", () => {
    expect(toSimplifiedZh("福岡市地下鉄駅舎改良工事", "JP")).toBe("福岡市地下鉄駅舎改良工事");
    expect(toSimplifiedZh("福岡市地下鉄駅舎改良工事", "jp")).toBe("福岡市地下鉄駅舎改良工事");
    expect(toSimplifiedZh("福岡市地下鉄駅舎改良工事", "KR")).toBe("福岡市地下鉄駅舎改良工事");
    // 同一文本在非 JP/KR 行会正常转简（岡→冈 是标准映射；駅/舎 等日文特有字形保持原样）
    expect(toSimplifiedZh("岡山縣岡北市場", "TW")).toBe("冈山县冈北市场");
  });
});

describe("simplifiedChineseText — 中文列兜底填充", () => {
  it("中文原文返回简体值", () => {
    expect(simplifiedChineseText("信義國民小學", "TW")).toBe("信义国民小学");
    expect(simplifiedChineseText("屏东县政府环境保护局", "TW")).toBe("屏东县政府环境保护局");
  });

  it("外文/空值返回空串（中文列不得塞入外文原文）", () => {
    expect(simplifiedChineseText("Ministry of Health", "US")).toBe("");
    expect(simplifiedChineseText("", "US")).toBe("");
    // 含假名/谚文不视为中文
    expect(simplifiedChineseText("東北地整 ゆざわ", "JP")).toBe("");
  });

  it("JP/KR 纯汉字返回空串（避免日韩机构名冒充中文）", () => {
    expect(simplifiedChineseText("福岡市役所", "JP")).toBe("");
    expect(simplifiedChineseText("서울특별시", "KR")).toBe("");
  });

  it("noticeValues：buyer_name_cn 缺失时从中文原文兜底，外文原文不兜底", () => {
    const filled = noticeValues(prepared({
      buyer_name: "屏東縣政府環境保護局",
      country_code: "TW",
    }), 12);
    expect(filled.buyer_name_zh).toBe("屏东县政府环境保护局");

    const foreign = noticeValues(prepared({
      buyer_name: "Ministry of Health",
      country_code: "US",
    }), 12);
    expect(foreign.buyer_name_zh).toBeNull();
  });
});

/**
 * 水位推进口径护栏（2026-12-10）
 *
 * 选行是 `id > 水位`，所以水位一旦越过「落库失败的行」就**永久跳过**它 ——
 * 这正是 12-04/08/09/10 五次 ingest 崩溃后不敢推进水位的原因。
 * 现在允许部分失败继续跑，水位必须停在失败批次之前。
 */
describe("watermarkPrefix — 失败批次不越水位", () => {
  it("全部成功：水位可推进到本轮最大 id", () => {
    expect(watermarkPrefix([11, 12, 13], [])).toEqual([11, 12, 13]);
  });

  it("中段失败：只保留失败 id 之前的连续前缀", () => {
    expect(watermarkPrefix([11, 12, 13, 14, 15], [13])).toEqual([11, 12]);
  });

  it("首批失败：水位一步不动（整轮下轮重试）", () => {
    expect(watermarkPrefix([11, 12, 13], [11, 12, 13])).toEqual([]);
  });

  it("末批失败：前缀到失败 id 为止，不回退已成功的行", () => {
    expect(watermarkPrefix([11, 12, 13, 14], [14])).toEqual([11, 12, 13]);
  });

  it("失败集合乱序也按最小失败 id 截断", () => {
    expect(watermarkPrefix([11, 12, 13, 14], [14, 12])).toEqual([11]);
  });

  it("不改写入参（纯函数）", () => {
    const processed = [11, 12, 13];
    watermarkPrefix(processed, [13]);
    expect(processed).toEqual([11, 12, 13]);
  });
});
