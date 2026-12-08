/**
 * 产品清单导入（F02：上传 Excel 产品清单）
 * @module lib/services/procurement/spreadsheet
 *
 * @description 只支持 .xlsx（ZIP + sharedStrings/sheet1 解析，零额外运行时依赖）。
 *              返回结构化行，由调用方映射为采购明细；解析失败一律抛错，不静默出半份清单。
 */
import JSZip from "jszip";

export interface ImportedItemRow {
  lotNo: string;
  /** 标包名称（可选；同一标包取第一非空值） */
  lotTitle: string;
  /** 投标范围说明（可选；同一标包取第一非空值） */
  lotScopeNote: string;
  /** 标包级资质/认证要求（可选） */
  lotQualification: string;
  /** 标包级技术标准/规格要求（可选） */
  lotTechnical: string;
  /** 标包级验收方式（可选） */
  lotAcceptance: string;
  /** 标包级质保/备件要求（可选） */
  lotWarranty: string;
  /** 标包交付天数（可选） */
  lotDeliveryDays: number | null;
  /** 标包交付说明（可选） */
  lotDeliveryNote: string;
  /** 标包评标方式（可选，AWARD_METHOD 值） */
  lotAwardMethod: string;
  /** 标包评标说明（可选） */
  lotAwardNote: string;
  nameZh: string;
  spec: string;
  quantity: number | null;
  qtyUnit: string;
}

export interface ParsedProductList {
  items: ImportedItemRow[];
  /** 跳过的空行/无法识别行数（前端可提示） */
  skipped: number;
}

/** 标准模板表头校验失败：调用方据此返回明确的“请下载模板”错误 */
export class ProductListHeaderError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super("PRODUCT_LIST_HEADER_INVALID");
    this.name = "ProductListHeaderError";
    this.missing = missing;
  }
}

const LOT_ALIASES = ["标包号", "包号", "标段号", "标包", "标段", "lot"];
const LOT_TITLE_ALIASES = ["标包名称", "标段名称", "包名称", "lot title", "lottitle"];
const LOT_SCOPE_ALIASES = ["投标范围说明", "标包范围说明", "标包范围", "范围说明", "lot scope", "lotscope", "scope"];
const LOT_QUALIFICATION_ALIASES = ["资质要求", "资质/认证", "认证要求", "qualification", "qualificationrequirements"];
const LOT_TECHNICAL_ALIASES = ["技术要求", "技术标准", "technicalrequirements", "technicalspec"];
const LOT_ACCEPTANCE_ALIASES = ["验收方式", "验收标准", "acceptancemethod", "acceptance"];
const LOT_WARRANTY_ALIASES = ["质保要求", "质保", "warrantyterms", "warranty"];
const LOT_DELIVERY_DAYS_ALIASES = ["交付天数", "交货天数", "deliverydays", "leadtime"];
const LOT_DELIVERY_NOTE_ALIASES = ["交付说明", "交货说明", "deliverynote"];
const LOT_AWARD_METHOD_ALIASES = ["评标方式", "评标方法", "awardmethod"];
const LOT_AWARD_NOTE_ALIASES = ["评标说明", "awardnote"];
const NAME_ALIASES = ["产品", "名称", "品名", "货物", "服务", "name", "item", "product"];
const SPEC_ALIASES = ["规格", "型号", "参数", "技术要求", "spec", "model", "description"];
const QTY_ALIASES = ["数量", "qty", "quantity", "采购数量"];
const UNIT_ALIASES = ["单位", "unit", "uom"];

function norm(s: string): string {
  return s.replace(/\s+/g, "").toLowerCase();
}

/** 先精确匹配（避免「标包名称」被「标包」抢走），再退回包含匹配 */
function pickIndex(header: string[], aliases: string[], exclude: string[] = []): number {
  const normalized = header.map(norm);
  for (const alias of aliases) {
    const exact = normalized.indexOf(norm(alias));
    if (exact >= 0) return exact;
  }
  return normalized.findIndex(
    (h) => !exclude.some((e) => h.includes(norm(e))) && aliases.some((a) => h.includes(norm(a))),
  );
}

function colIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function decodeXml(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** .xlsx → 二维表（第一个工作表） */
export async function parseXlsx(buffer: Buffer): Promise<string[][]> {
  const zip = await JSZip.loadAsync(buffer);
  const sharedXml = await zip.file("xl/sharedStrings.xml")?.async("string");
  const shared: string[] = [];
  if (sharedXml) {
    for (const m of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      const texts = [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1]));
      shared.push(decodeXml(texts.join("")));
    }
  }
  const sheet =
    (await zip.file("xl/worksheets/sheet1.xml")?.async("string")) ??
    (await zip.file("xl/worksheets/sheet.xml")?.async("string"));
  if (!sheet) throw new Error("XLSX_NO_SHEET");

  const rows: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const c of rowMatch[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = c[1];
      const body = c[2];
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/);
      const idx = refMatch ? colIndex(refMatch[1]) : cells.length;
      const type = attrs.match(/\bt="([^"]+)"/)?.[1] ?? "";
      let value: string;
      if (type === "s") {
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "";
        value = shared[Number(v)] ?? "";
      } else if (type === "inlineStr") {
        value = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1])).join("");
      } else {
        value = decodeXml(body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "");
      }
      cells[idx] = value.trim();
    }
    if (cells.some((v) => v)) rows.push(Array.from(cells, (v) => v ?? ""));
  }
  return rows;
}

/** 表头映射 → 明细行（无表头时按 名称/规格/数量/单位/标包 顺序） */
export function rowsToItems(
  rows: string[][],
  options: { requireHeader?: boolean } = {},
): ParsedProductList {
  const nonEmpty = rows.filter((r) => r.some((c) => String(c ?? "").trim() !== ""));
  if (nonEmpty.length === 0) return { items: [], skipped: 0 };

  const header = nonEmpty[0].map((c) => String(c ?? ""));
  const idx = {
    lot: pickIndex(header, LOT_ALIASES, ["名称", "范围", "title", "scope"]),
    lotTitle: pickIndex(header, LOT_TITLE_ALIASES),
    lotScope: pickIndex(header, LOT_SCOPE_ALIASES),
    lotQualification: pickIndex(header, LOT_QUALIFICATION_ALIASES),
    lotTechnical: pickIndex(header, LOT_TECHNICAL_ALIASES),
    lotAcceptance: pickIndex(header, LOT_ACCEPTANCE_ALIASES),
    lotWarranty: pickIndex(header, LOT_WARRANTY_ALIASES),
    lotDeliveryDays: pickIndex(header, LOT_DELIVERY_DAYS_ALIASES),
    lotDeliveryNote: pickIndex(header, LOT_DELIVERY_NOTE_ALIASES),
    lotAwardMethod: pickIndex(header, LOT_AWARD_METHOD_ALIASES),
    lotAwardNote: pickIndex(header, LOT_AWARD_NOTE_ALIASES),
    name: pickIndex(header, NAME_ALIASES, ["标包", "标段", "包号", "lot"]),
    spec: pickIndex(header, SPEC_ALIASES),
    qty: pickIndex(header, QTY_ALIASES),
    unit: pickIndex(header, UNIT_ALIASES),
  };
  const hasHeader = idx.name >= 0;
  // 平台只接受按标准模板整理的清单：没有可识别的“产品/服务名称”列时，
  // 不能把第一行当数据硬导（否则外部表头会被拆成错列垃圾数据）。
  if (options.requireHeader && !hasHeader) {
    throw new ProductListHeaderError(["产品/服务名称"]);
  }
  const body = hasHeader ? nonEmpty.slice(1) : nonEmpty;
  const items: ImportedItemRow[] = [];
  let skipped = 0;

  for (const r of body) {
    const get = (i: number): string => (i >= 0 ? String(r[i] ?? "").trim() : "");
    const nameZh = hasHeader ? get(idx.name) : String(r[0] ?? "").trim();
    if (!nameZh) {
      skipped++;
      continue;
    }
    const qtyRaw = (hasHeader ? get(idx.qty) : String(r[2] ?? "")).replace(/[,，\s]/g, "");
    const quantity = qtyRaw && Number.isFinite(Number(qtyRaw)) ? Number(qtyRaw) : null;
    const deliveryDaysRaw = (hasHeader ? get(idx.lotDeliveryDays) : "").replace(/[,，\s]/g, "");
    const lotDeliveryDays = deliveryDaysRaw && Number.isFinite(Number(deliveryDaysRaw))
      ? Number(deliveryDaysRaw)
      : null;
    items.push({
      lotNo: hasHeader ? get(idx.lot) : String(r[4] ?? "").trim(),
      lotTitle: hasHeader ? get(idx.lotTitle) : "",
      lotScopeNote: hasHeader ? get(idx.lotScope) : "",
      lotQualification: hasHeader ? get(idx.lotQualification) : "",
      lotTechnical: hasHeader ? get(idx.lotTechnical) : "",
      lotAcceptance: hasHeader ? get(idx.lotAcceptance) : "",
      lotWarranty: hasHeader ? get(idx.lotWarranty) : "",
      lotDeliveryDays: hasHeader ? lotDeliveryDays : null,
      lotDeliveryNote: hasHeader ? get(idx.lotDeliveryNote) : "",
      lotAwardMethod: hasHeader ? get(idx.lotAwardMethod) : "",
      lotAwardNote: hasHeader ? get(idx.lotAwardNote) : "",
      nameZh,
      spec: hasHeader ? get(idx.spec) : String(r[1] ?? "").trim(),
      quantity,
      qtyUnit: (hasHeader ? get(idx.unit) : String(r[3] ?? "")).trim() || "件",
    });
  }
  return { items, skipped };
}

/** 统一入口：按扩展名选择解析器 */
export async function parseProductList(
  buffer: Buffer,
  filename: string,
  options: { requireHeader?: boolean } = {},
): Promise<ParsedProductList> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".xlsx")) {
    return rowsToItems(await parseXlsx(buffer), options);
  }
  throw new Error("UNSUPPORTED_FORMAT");
}
