/**
 * 平台整理渲染器
 * Curated content renderer
 *
 * @module lib/services/notice-public/render-curated
 * @description 把结构化抽取结果渲染成「五段式」平台整理文本（中/英）：
 *                一、项目概况 / 二、采购内容 / 三、关键商务条款 / 四、资格要求 / 五、投标要点
 *
 *              设计原则：
 *              - 只做模板拼装，不再让模型"写摘要"——品目一行一条、条款一条一项，
 *                数量与单位原样来自字段，模型无法漏项或改写；
 *              - 缺数据写「未披露」，段落不消失（格式稳定，抽查一眼能看出缺哪段）；
 *              - 段落职责不重叠：商务条款只放字段类事实（付款/交货/保证金/时间节点），
 *                资格要求放全部要求项，投标要点只放技术/交付/语言/质保/认证类要点；
 *              - 中英同一份数据、两套模板，标点与连接词各用各的。
 *
 *              纯函数，无 IO 依赖，便于单测与回放。
 */

/** 采购标的（对应 notice_items 一行） */
export interface CuratedItemInput {
  /** 招标文件里的物料/品目编码（如 PM05ALP001），无则空 */
  code?: string | null;
  nameZh?: string | null;
  nameEn?: string | null;
  quantity?: number | null;
  unit?: string | null;
  /** 标段号 */
  lotNo?: string | null;
  /** 规格键值（规格/包装等） */
  specs?: Record<string, string> | null;
}

/** 资格要求（对应 notice_requirement_items 一行） */
export interface CuratedRequirementInput {
  type: string;
  importance: string;
  title: string;
  rawText?: string | null;
}

/** 公告层字段（对应 notice_public 列） */
export interface CuratedNoticeInput {
  title?: string | null;
  buyerName?: string | null;
  countryCode?: string | null;
  incoterm?: string | null;
  paymentTerms?: string | null;
  deliveryDaysRequired?: number | null;
  contractDurationDays?: number | null;
  estimatedValue?: string | number | null;
  currencyCode?: string | null;
  timeline?: Record<string, unknown> | null;
}

export interface CuratedInput {
  notice: CuratedNoticeInput;
  items: CuratedItemInput[];
  requirements: CuratedRequirementInput[];
}

const EMPTY = { zh: "未披露", en: "Not disclosed" };

/** 数字加千分位（1,300） */
function fmtNum(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "";
  return n.toLocaleString("en-US");
}

/** 规格对象 → 短摘要（取前 3 个键值，包装单独处理） */
function specBrief(specs: Record<string, string> | null | undefined): string {
  if (!specs) return "";
  const skip = /包装|packaging|pack size/i;
  const parts = Object.entries(specs)
    .filter(([k, v]) => v && !skip.test(k))
    .slice(0, 3)
    .map(([, v]) => String(v).trim())
    .filter(Boolean);
  return parts.join("，");
}

/** 包装信息 */
function packOf(specs: Record<string, string> | null | undefined): string {
  if (!specs) return "";
  for (const [k, v] of Object.entries(specs)) {
    if (/包装|packaging|pack size|pack/i.test(k) && v) return String(v).trim();
  }
  return "";
}

/** 按类型取要求（去重、保序）；返回对象，展示层按语言决定用标题还是原文 */
function pickReqs(reqs: CuratedRequirementInput[], types: string[]): CuratedRequirementInput[] {
  const seen = new Set<string>();
  const out: CuratedRequirementInput[] = [];
  for (const r of reqs) {
    if (!types.includes(r.type)) continue;
    const key = r.title.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/** timeline 键 → 展示标签 */
function timelineLabel(key: string, zh: boolean): string {
  const map: Record<string, [string, string]> = {
    questionsDeadline: ["提问截止", "Questions deadline"],
    siteVisit: ["现场踏勘", "Site visit"],
    award: ["授予日期", "Award date"],
    deliveryRaw: ["交付期原文", "Delivery period"],
  };
  const hit = map[key];
  if (!hit) return key;
  return zh ? hit[0] : hit[1];
}

/** 单语渲染 */
function build(input: CuratedInput, locale: "zh" | "en"): string {
  const { notice, items, requirements } = input;
  const zh = locale === "zh";
  const P = zh
    ? { comma: "，", semi: "；", colon: "：", dot: "。", sp: "" }
    : { comma: ", ", semi: "; ", colon: ": ", dot: ". ", sp: " " };

  const H = zh
    ? {
        s1: "一、项目概况",
        s2: `二、采购内容（${items.length} 个品目）`,
        s3: "三、关键商务条款",
        s4: "四、资格要求",
        s5: "五、投标要点",
      }
    : {
        s1: "1. Overview",
        s2: `2. Scope of supply (${items.length} item${items.length === 1 ? "" : "s"})`,
        s3: "3. Key commercial terms",
        s4: "4. Qualification requirements",
        s5: "5. Bidding notes",
      };

  const empty = zh ? EMPTY.zh : EMPTY.en;
  // 英文版没有独立英文标题时，直接用原文片段（multi-language 标里原文多为英文），
  // 避免出现「[Mandatory] 仅限小型企业投标」这种中英混排。
  const titleOf = (r: CuratedRequirementInput): string => {
    const t = r.title.trim();
    if (zh) return t;
    const raw = (r.rawText || "").trim().replace(/\s+/g, " ");
    return raw ? raw.slice(0, 140) : t;
  };
  const buyer = notice.buyerName?.trim() || (zh ? "采购方" : "the buyer");
  const title = notice.title?.trim() || empty;
  const days = (n: number | null | undefined) =>
    typeof n === "number" && n > 0 ? (zh ? `${n} 天` : `${n} days`) : "";

  // ── 一、项目概况：买方 + 项目 + 关键事实 + 主要时间节点 ──
  const facts: string[] = [];
  if (notice.contractDurationDays) facts.push(zh ? `合同期 ${days(notice.contractDurationDays)}` : `contract duration ${days(notice.contractDurationDays)}`);
  if (notice.incoterm) facts.push(zh ? `交货条件 ${notice.incoterm}` : `delivery terms ${notice.incoterm}`);
  if (notice.deliveryDaysRequired) facts.push(zh ? `交付期 ${days(notice.deliveryDaysRequired)}` : `delivery lead time ${days(notice.deliveryDaysRequired)}`);
  if (notice.estimatedValue && notice.currencyCode) facts.push(zh ? `预算 ${notice.estimatedValue} ${notice.currencyCode}` : `budget ${notice.estimatedValue} ${notice.currencyCode}`);

  const tl = notice.timeline || {};
  const mainNodes = ["questionsDeadline", "siteVisit", "award"]
    .map((k) => {
      const v = tl[k];
      return v && typeof v === "string" ? `${timelineLabel(k, zh)}${P.colon}${v}` : "";
    })
    .filter(Boolean);

  const s1 = [
    zh ? `${buyer} 就「${title}」公开招标。` : `${buyer} invites bids for "${title}".`,
    facts.length ? facts.join(P.semi) + P.dot : "",
    mainNodes.length ? mainNodes.join(P.semi) + P.dot : "",
  ].filter(Boolean).join(zh ? "" : " ").replace(/\\s{2,}/g, " ").trim();

  // ── 二、采购内容：逐条，不合并 ──
  const itemLines = items.map((it, i) => {
    const name = (zh ? it.nameZh : it.nameEn) || it.nameZh || it.nameEn || empty;
    const code = it.code?.trim() || "";
    const brief = specBrief(it.specs);
    const pack = packOf(it.specs);
    const qty = it.quantity != null ? fmtNum(it.quantity) : "";
    const unit = it.unit?.trim() || "";
    const qtyText = qty ? `${qty}${unit ? " " + unit : ""}` : "";
    const head = [code, name].filter(Boolean).join(" ");
    const mid = [brief, pack].filter(Boolean).join(P.comma);
    const tail = qtyText ? P.colon + qtyText : "";
    return `${i + 1}. ${head}${mid ? P.comma + mid : ""}${tail}`;
  });
  const s2 = itemLines.length ? itemLines.join("\n") : empty;

  // ── 三、关键商务条款：字段类事实，不与资格要求重复 ──
  const commercial: string[] = [];
  if (notice.paymentTerms) commercial.push(`${zh ? "付款方式" : "Payment"}${P.colon}${notice.paymentTerms}`);
  if (notice.incoterm) commercial.push(`${zh ? "交货条件" : "Incoterm"}${P.colon}${notice.incoterm}`);
  const deliveryRaw = tl.deliveryRaw;
  if (typeof deliveryRaw === "string" && deliveryRaw.trim()) {
    commercial.push(`${zh ? "交付期原文" : "Delivery period"}${P.colon}${deliveryRaw.trim()}`);
  }
  for (const r of pickReqs(requirements, ["bond"])) commercial.push(`${zh ? "投标保证金" : "Bid security"}${P.colon}${titleOf(r)}`);
  const s3 = commercial.length ? commercial.map((x) => `· ${x}`).join("\n") : empty;

  // ── 四、资格要求：全部要求项，强制在前 ──
  const mandatory = requirements.filter((r) => r.importance === "mandatory");
  const others = requirements.filter((r) => r.importance !== "mandatory");
  const qual = [...mandatory, ...others].map((r) => {
    const tag = r.importance === "mandatory" ? (zh ? "【强制】" : "[Mandatory] ")
      : r.importance === "preferred" ? (zh ? "【加分】" : "[Preferred] ") : (zh ? "【评分】" : "[Scored] ");
    return `· ${tag}${titleOf(r)}`;
  });
  const s4 = qual.length ? qual.join("\n") : empty;

  // ── 五、投标要点：技术/交付/语言/质保/认证类要点（与四不重复列 submission/commercial）──
  const notes: string[] = [];
  const noteGroup = (types: string[], zhLabel: string, enLabel: string) => {
    for (const r of pickReqs(requirements, types)) notes.push(`${zh ? zhLabel : enLabel}${P.colon}${titleOf(r)}`);
  };
  noteGroup(["technical"], "技术", "Technical");
  noteGroup(["delivery"], "交付", "Delivery");
  noteGroup(["language"], "语言", "Language");
  noteGroup(["warranty"], "质保", "Warranty");
  noteGroup(["certification"], "认证", "Certification");
  const s5 = notes.length ? notes.map((x) => `· ${x}`).join("\n") : empty;

  const sep = "\n\n";
  return [H.s1, s1, H.s2, s2, H.s3, s3, H.s4, s4, H.s5, s5].join(sep);
}

/**
 * 渲染五段式平台整理文本（中英两份）。
 * @returns `{ zh, en }`；任一段落数据缺失时写「未披露」，不省略段落
 */
export function renderCurated(input: CuratedInput): { zh: string; en: string } {
  return { zh: build(input, "zh"), en: build(input, "en") };
}
