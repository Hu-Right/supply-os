/**
 * platform/alias-store 单测：唯一读表入口、缓存、降级、归一键折叠。
 *
 * 2026-12-03 起别名表（platform_aliases）已并回 `platform`（迁移 095），
 * 快照从 platform 行构建：canonical = short_name / name_zh / code，host 取 base_url 域，
 * aliases 列为换行分隔的补充写法。
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import {
  loadPlatformAliasSnapshot,
  normalizePlatformKey,
  hostOf,
  invalidatePlatformAliasCache,
  __resetPlatformAliasStoreForTest,
} from "@/lib/services/platform/alias-store";

beforeEach(() => {
  __resetPlatformAliasStoreForTest();
  vi.restoreAllMocks();
});

describe("normalizePlatformKey（折叠多种拼法）", () => {
  it("域名 / 下划线码 归一到同一无空白键", () => {
    expect(normalizePlatformKey("mercadopublico.cl")).toBe("mercadopublicocl");
    expect(normalizePlatformKey("mercadopublico_cl")).toBe(normalizePlatformKey("mercadopublico.cl"));
    expect(normalizePlatformKey("eprocure.gov.in")).toBe(normalizePlatformKey("eprocure_gov_in"));
  });
  it("去协议 / www / 路径 / userinfo / 端口", () => {
    expect(normalizePlatformKey("https://www.sam.gov/notices/123")).toBe("samgov");
    expect(normalizePlatformKey("user@Host.com:8080/x")).toBe("hostcom");
  });
  it("显示名（含空格/重音）折叠", () => {
    expect(normalizePlatformKey("Mercado Público")).toBe("mercadopublico");
    expect(normalizePlatformKey("Contratación del Estado")).toBe("contrataciondelestado");
  });
});

describe("hostOf（提取点分 host，供后缀下钻）", () => {
  it("host 形态返回点分域（去 scheme/www/路径）", () => {
    expect(hostOf("http://public.mtender.gov.md/abc")).toBe("public.mtender.gov.md");
    expect(hostOf("www.SAM.gov")).toBe("sam.gov");
  });
  it("非 host（无点）视为码/名 → 空串", () => {
    expect(hostOf("ungm")).toBe("");
    expect(hostOf("TED")).toBe("");
    expect(hostOf("")).toBe("");
  });
});

describe("loadPlatformAliasSnapshot（platform 表）", () => {
  function makePool(rows: unknown[]) {
    const query = vi.fn(async () => [rows]);
    return { pool: { query } as unknown as Pool, query };
  }

  const PLATFORM_ROWS = [
    {
      code: "ted", short_name: "TED", name_zh: "欧盟招标公告网", name_cn: null,
      base_url: "https://ted.europa.eu", aliases: "ted.europa.eu\nTED",
    },
    {
      code: "dgmarket", short_name: "DG Market", name_zh: null, name_cn: "DG 市场",
      base_url: "https://mcc.dgmarket.com/abc", aliases: null,
    },
    {
      code: "sam", short_name: "SAM", name_zh: "美国联邦采购", name_cn: null,
      base_url: null, aliases: "sam.gov\nbeta.sam.gov",
    },
    {
      // 真库常见形态：name_zh 是英文短名，name_cn 才是中文全名
      code: "petronect", short_name: "PETRONECT", name_zh: "Petronect",
      name_cn: "巴西石油采购平台（Petronect）",
      base_url: "https://www.petronect.com.br", aliases: null,
    },
  ];

  it("按归一键 + host 维表建快照", async () => {
    const { pool } = makePool(PLATFORM_ROWS);
    const snap = await loadPlatformAliasSnapshot(pool);
    expect(snap.byKey.get(normalizePlatformKey("ted.europa.eu"))?.canonical).toBe("TED");
    expect(snap.byKey.get("ted")?.zh).toBe("欧盟招标公告网");
    // 中文展示优先 name_cn，不能把英文短名 name_zh 当中文
    expect(snap.byKey.get("petronect")?.zh).toBe("巴西石油采购平台（Petronect）");
    expect(snap.byHost.get("ted.europa.eu")?.canonical).toBe("TED");
    expect(snap.byHost.get("mcc.dgmarket.com")?.canonical).toBe("DG Market");
    // 无 base_url 时只建归一键（aliases 里的域名可命中）
    expect(snap.byKey.get(normalizePlatformKey("beta.sam.gov"))?.canonical).toBe("SAM");
    expect(snap.byHost.has("sam.gov")).toBe(false);
  });

  it("第二次命中缓存，不再查库", async () => {
    const { pool, query } = makePool(PLATFORM_ROWS);
    await loadPlatformAliasSnapshot(pool);
    await loadPlatformAliasSnapshot(pool);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("失效缓存后重查", async () => {
    const { pool, query } = makePool(PLATFORM_ROWS);
    await loadPlatformAliasSnapshot(pool);
    invalidatePlatformAliasCache();
    await loadPlatformAliasSnapshot(pool);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("查库失败：无缓存 → 空快照 + 告警", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pool = { query: vi.fn(async () => { throw new Error("db down"); }) } as unknown as Pool;
    const snap = await loadPlatformAliasSnapshot(pool);
    expect(snap.byKey.size).toBe(0);
    expect(snap.byHost.size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
