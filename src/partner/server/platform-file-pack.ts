/**
 * 采购文件包：平台生成的采购规则、响应格式与需求说明书模板。
 *
 * 项目专属的技术、交付、资格、商务内容由采购方通过采购文件/技术规格书和采购清单上传；
 * 这里只生成所有项目通用的规则、格式和填写提示，并带入当前公告字段。
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { translate } from "@/partner/core/i18n";
import {
  PROCUREMENT_ATTACHMENT_CHECKLIST,
  PROCUREMENT_BIDDING_GLOSSARY,
} from "@/partner/shared/constants/procurement-attachment-checklist";
import {
  GENERATED_BID_FORMAT_KIND,
  GENERATED_PROCUREMENT_FILE_KIND,
  isGeneratedProcurementKind,
} from "@/partner/shared/constants/procurement-attachments";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const FONT = { ascii: "Arial", eastAsia: "Microsoft YaHei", hAnsi: "Arial" };
const TITLE_COLOR = "1F3864";
const BODY_COLOR = "333333";
const MUTED_COLOR = "666666";

export interface FilePackDoc {
  kind: string;
  filename: string;
  contentType: string;
  buffer: Buffer;
}

export interface FilePackData {
  reference: string;
  versionNo: number;
  title: string;
  buyerOrgName: string;
  background: string | null;
  usageEnv: string | null;
  otherNotes: string | null;
  internalProjectNo: string | null;
  purpose: string;
  objectTypes: string;
  method: string;
  primaryUgtCode: string | null;
  budgetAmount: string | null;
  budgetCurrency: string;
  budgetPublic: boolean;
  maxPriceAmount: string | null;
  fundingSource: string | null;
  deliveryCountry: string | null;
  quoteDeadlineAt: number | null;
  qaDeadlineAt: number | null;
  supplierType: string;
  contactDisclosure: string;
  compliance: unknown;
  attachments: Array<{ kind: string; filename: string }>;
}

/** 从当前项目行组装文件包生成数据（versionNo 用本次要生成/提交的版本） */
export function filePackDataOf(input: {
  project: {
    reference: string;
    title_zh: string;
    buyer_id?: number;
    background: string | null;
    usage_env: string | null;
    other_notes: string | null;
    internal_project_no: string | null;
    purpose: string;
    object_types: string;
    method: string;
    primary_ugt_code: string | null;
    budget_amount: string | number | null;
    budget_currency: string;
    budget_public: number;
    max_price_amount: string | number | null;
    funding_source: string | null;
    delivery_country: string | null;
    quote_deadline_at: number | null;
    supplier_type: string;
    contact_disclosure: string;
    compliance: unknown;
  };
  buyerOrgName: string;
  qaDeadlineAt: number | null;
  attachments: Array<{ kind: string; filename: string }>;
  versionNo: number;
}): FilePackData {
  const p = input.project;
  return {
    reference: String(p.reference ?? ""),
    versionNo: input.versionNo,
    title: String(p.title_zh ?? ""),
    buyerOrgName: input.buyerOrgName,
    background: p.background ?? null,
    usageEnv: p.usage_env ?? null,
    otherNotes: p.other_notes ?? null,
    internalProjectNo: p.internal_project_no ?? null,
    purpose: String(p.purpose ?? ""),
    objectTypes: String(p.object_types ?? ""),
    method: String(p.method ?? "rfq"),
    primaryUgtCode: p.primary_ugt_code ?? null,
    budgetAmount: p.budget_amount == null ? null : String(p.budget_amount),
    budgetCurrency: String(p.budget_currency ?? ""),
    budgetPublic: Number(p.budget_public) === 1,
    maxPriceAmount: p.max_price_amount == null ? null : String(p.max_price_amount),
    fundingSource: p.funding_source ?? null,
    deliveryCountry: p.delivery_country ?? null,
    quoteDeadlineAt: p.quote_deadline_at == null ? null : Number(p.quote_deadline_at),
    qaDeadlineAt: input.qaDeadlineAt,
    supplierType: String(p.supplier_type ?? "any"),
    contactDisclosure: String(p.contact_disclosure ?? "none"),
    compliance: p.compliance,
    attachments: input.attachments,
  };
}

const PURPOSE_LABELS: Record<string, string> = {
  real: "真实采购",
  budgeting: "预算阶段",
  research: "市场调研",
  future_plan: "未来计划",
};
const OBJECT_TYPE_LABELS: Record<string, string> = {
  goods: "货物",
  service: "服务",
  engineering: "工程",
  solution: "综合解决方案",
};
const METHOD_LABELS: Record<string, string> = {
  rfq: "询价（RFQ）",
  itb: "招标（ITB）",
  rfp: "方案征集（RFP）",
  eoi: "意向征集（EOI）",
  lta: "长期协议（LTA）",
};
const FUNDING_LABELS: Record<string, string> = {
  government: "政府预算",
  intl_aid: "国际援助",
  self_funded: "企业自筹",
  other: "其他",
};
const SUPPLIER_TYPE_LABELS: Record<string, string> = {
  any: "不限（制造商、代理、贸易商均可）",
  manufacturer_or_agent: "制造商或授权代理",
  manufacturer_only: "仅制造商直投",
};
const DISCLOSURE_LABELS: Record<string, string> = {
  none: "不公开",
  org_only: "仅公开采购方名称",
  budget_all: "公开名称与预算",
};
const COMPLIANCE_LABELS: Record<string, string> = {
  export_control: "出口管制",
  dangerous: "危险品",
  medical: "医疗",
  dual_use: "军民两用",
  other: "其他限制",
};
const ATTACHMENT_KIND_LABELS: Record<string, string> = {
  purchase_list: "采购清单",
  requirement: "采购需求说明书",
  tech_doc: "技术规格书",
  drawing: "图纸",
  bom: "BOM 清单",
  sample: "样品照片",
  other: "其他附件",
};

function text(value: unknown, fallback = "—"): string {
  if (value == null) return fallback;
  const out = String(value).trim();
  return out || fallback;
}

function dateTime(seconds: number | null): string {
  if (!seconds) return "—";
  const d = new Date(seconds * 1000);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function money(amount: string | null, currency: string): string {
  if (amount == null || amount === "") return "—";
  const n = Number(amount);
  return `${Number.isFinite(n) ? n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : amount} ${currency}`;
}

function objectTypes(value: string): string {
  return value.split(",").map((s) => s.trim()).filter(Boolean)
    .map((s) => OBJECT_TYPE_LABELS[s] ?? s).join(" / ") || "—";
}

function complianceText(value: unknown): string {
  if (!value) return "无";
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== "object") return "无";
    const obj = parsed as { flags?: unknown; note?: unknown };
    const flags = Array.isArray(obj.flags)
      ? obj.flags.filter((x): x is string => typeof x === "string").map((x) => COMPLIANCE_LABELS[x] ?? x)
      : [];
    const note = typeof obj.note === "string" ? obj.note.trim() : "";
    if (flags.length && note) return `${flags.join(" / ")}：${note}`;
    return flags.join(" / ") || note || "无";
  } catch {
    return "无";
  }
}

function run(value: string, opts: { size?: number; bold?: boolean; color?: string; italics?: boolean } = {}): TextRun {
  return new TextRun({
    text: value,
    font: FONT,
    size: opts.size ?? 21,
    bold: opts.bold,
    color: opts.color ?? BODY_COLOR,
    italics: opts.italics,
  });
}

function p(value: string, opts: { size?: number; bold?: boolean; color?: string; before?: number; after?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; indent?: number } = {}): Paragraph {
  return new Paragraph({
    alignment: opts.align,
    spacing: { before: opts.before ?? 0, after: opts.after ?? 80, line: 320 },
    indent: opts.indent == null ? undefined : { left: opts.indent },
    children: [run(value, { size: opts.size, bold: opts.bold, color: opts.color })],
  });
}

function title(value: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 80 },
    children: [run(value, { size: 34, bold: true, color: TITLE_COLOR })],
  });
}

function subtitle(value: string): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 200 },
    children: [run(value, { size: 20, color: MUTED_COLOR })],
  });
}

function heading(value: string): Paragraph {
  return new Paragraph({
    spacing: { before: 260, after: 80 },
    children: [run(value, { size: 26, bold: true, color: TITLE_COLOR })],
  });
}

function bullet(value: string): Paragraph {
  return new Paragraph({
    spacing: { before: 20, after: 40, line: 300 },
    indent: { left: 320, hanging: 180 },
    children: [run(`• ${value}`, { size: 20 })],
  });
}

function callout(value: string): Paragraph {
  return new Paragraph({
    spacing: { before: 120, after: 140, line: 300 },
    indent: { left: 220 },
    shading: { type: ShadingType.CLEAR, fill: "FFF4E5" },
    children: [run(value, { size: 19, color: "8A4B08" })],
  });
}

const TABLE_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
} as const;

function cell(width: number, value: string, header = false): TableCell {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    shading: header ? { type: ShadingType.CLEAR, fill: "E6F4F1" } : undefined,
    margins: { top: 70, bottom: 70, left: 80, right: 80 },
    children: [new Paragraph({ spacing: { after: 20 }, children: [run(value, { size: 18, bold: header })] })],
  });
}

function kvTable(rows: Array<[string, string]>): Table {
  return new Table({
    width: { size: 9000, type: WidthType.DXA },
    borders: TABLE_BORDERS,
    rows: rows.map(([label, value]) => new TableRow({
      children: [
        cell(2200, label, true),
        cell(6800, text(value)),
      ],
    })),
  });
}

function gridTable(headers: string[], rows: string[][], widths?: number[]): Table {
  const w = widths ?? headers.map(() => Math.floor(9000 / headers.length));
  return new Table({
    width: { size: 9000, type: WidthType.DXA },
    borders: TABLE_BORDERS,
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((h, i) => cell(w[i], h, true)) }),
      ...rows.map((row) => new TableRow({ children: row.map((v, i) => cell(w[i], v)) })),
    ],
  });
}

function baseDocument(body: Array<Paragraph | Table>, titleText: string, description: string): Document {
  return new Document({
    creator: "Supply OS",
    title: titleText,
    description,
    styles: { default: { document: { run: { font: FONT, size: 21, color: BODY_COLOR }, paragraph: { spacing: { after: 80, line: 320 } } } } },
    sections: [{ properties: { page: { margin: { top: 980, right: 980, bottom: 980, left: 980 } } }, children: body }],
  });
}

async function docxBuffer(doc: Document): Promise<Buffer> {
  return Packer.toBuffer(doc);
}

function userAttachments(data: FilePackData) {
  return data.attachments.filter((a) => !isGeneratedProcurementKind(a.kind) && !a.kind.startsWith("generated_"));
}

function checklistText(id: string): string {
  const item = PROCUREMENT_ATTACHMENT_CHECKLIST.find((x) => x.id === id);
  if (!item) return "";
  const value = translate(item.detailKey);
  return value === item.detailKey ? "" : value;
}

function commonMeta(data: FilePackData): Array<[string, string]> {
  return [
    ["项目名称", data.title],
    ["采购方", data.buyerOrgName],
    ["采购需求编号", data.reference],
    ["本次提交版本", `v${data.versionNo}`],
    ["采购性质", PURPOSE_LABELS[data.purpose] ?? data.purpose],
    ["采购方式", METHOD_LABELS[data.method] ?? data.method],
    ["需求对象", objectTypes(data.objectTypes)],
    ["采购品类", data.primaryUgtCode || "—"],
    ["预算", money(data.budgetAmount, data.budgetCurrency)],
    ["最高限价", money(data.maxPriceAmount, data.budgetCurrency)],
    ["预算是否公开", data.budgetPublic ? "公开" : "不公开"],
    ["资金来源", FUNDING_LABELS[data.fundingSource ?? ""] ?? text(data.fundingSource)],
    ["交付国家", data.deliveryCountry || "—"],
    ["报价截止", dateTime(data.quoteDeadlineAt)],
    ["答疑截止", dateTime(data.qaDeadlineAt)],
    ["供应商类型", SUPPLIER_TYPE_LABELS[data.supplierType] ?? data.supplierType],
    ["采购方信息公开范围", DISCLOSURE_LABELS[data.contactDisclosure] ?? data.contactDisclosure],
    ["内部项目编号", data.internalProjectNo || "—"],
    ["其他补充事宜", data.otherNotes || "—"],
    ["合规声明", complianceText(data.compliance)],
  ];
}

/** 生成《采购文件主体（平台规则版）》和《投标文件格式与声明模板》 */
export async function buildGeneratedPlatformDocs(data: FilePackData): Promise<FilePackDoc[]> {
  return [
    {
      kind: GENERATED_PROCUREMENT_FILE_KIND,
      filename: "01_采购文件主体（平台规则版）.docx",
      contentType: DOCX_MIME,
      buffer: await docxBuffer(await buildProcurementRulesDoc(data)),
    },
    {
      kind: GENERATED_BID_FORMAT_KIND,
      filename: "02_投标文件格式与声明模板.docx",
      contentType: DOCX_MIME,
      buffer: await docxBuffer(await buildBidFormatDoc(data)),
    },
  ];
}

async function buildProcurementRulesDoc(data: FilePackData): Promise<Document> {
  const attachments = userAttachments(data);
  const body: Array<Paragraph | Table> = [
    title("采购文件主体（平台规则版）"),
    subtitle(`采购需求编号：${data.reference}　｜　版本：v${data.versionNo}　｜　生成日期：${dateTime(Math.floor(Date.now() / 1000))}`),
    callout("本文件是采购文件包中的平台规则主体，由云境OS根据采购方提交的采购需求自动生成，用于说明平台通用流程和响应规则。项目专属的技术规格、供货范围、交付、验收、供应商资格、商务报价及合同要求，以采购方上传的《采购清单》和采购需求说明书、技术规格书为准。"),
    heading("一、采购项目概况"),
    kvTable(commonMeta(data)),
    heading("二、采购方式与评审原则"),
    p(`本项目采用${METHOD_LABELS[data.method] ?? data.method}方式。`),
  ];
  if (data.method === "rfq") {
    body.push(
      bullet("本项目公开发布，采用一轮报价，报价截止后不得修改报价。"),
      bullet("评审采用最低评标价法：先进行符合性审查，在通过审查的有效报价中，按含税总价由低到高排序，推荐最低合格报价的供应商为中标候选人。"),
      bullet("报价的含税/不含税口径、税率、运费、付款条件、报价有效期等以采购方上传的采购文件及采购清单为准。"),
    );
  } else {
    body.push(bullet("具体评审规则、响应文件要求和定标程序以采购公告及采购方上传的采购文件为准。"));
  }
  body.push(
    heading("三、报价与提交规则"),
    bullet(`报价截止时间：${dateTime(data.quoteDeadlineAt)}（北京时间）。`),
    bullet(`答疑/提问截止时间：${dateTime(data.qaDeadlineAt)}（北京时间）；未设置答疑截止的，按平台规则执行。`),
    bullet("供应商应在云境OS平台在线提交响应文件和报价。报价截止前可以修改；截止后不得修改报价或替换响应文件。"),
    bullet("供应商提交的报价、资格文件、技术响应及其他材料应当真实、完整、清晰，并与采购文件及采购清单逐项对应。"),
    heading("四、无效响应情形"),
    bullet("逾期提交，或未按采购文件要求的形式、格式和份数提交响应文件的。"),
    bullet("未提供采购文件要求的必备资格文件、声明、报价明细或技术响应文件，或关键内容缺失的。"),
    bullet("不满足采购文件规定的资格条件、实质性技术/商务要求，或报价超过最高限价的。"),
    bullet("同一供应商对同一采购需求提交多个相互矛盾的报价，或存在串通报价、弄虚作假等法律法规禁止情形的。"),
    bullet("采购文件规定的其他无效或否决情形。"),
    heading("五、合同与履约"),
    p("合同主要条款、交付、验收、质保、付款、违约及争议解决等，以采购方上传的采购文件、合同草案（如有）及最终签订合同为准。中标供应商应与采购方按采购文件及响应文件订立合同，不得实质性背离采购文件和响应文件。"),
    heading("六、采购方上传的附件"),
  );
  if (attachments.length === 0) {
    body.push(p("暂无采购方上传的附件。", { color: MUTED_COLOR }));
  } else {
    attachments.forEach((a, i) => {
      body.push(bullet(`${i + 1}. ${a.filename}（${ATTACHMENT_KIND_LABELS[a.kind] ?? a.kind}）`));
    });
  }
  body.push(
    heading("七、说明"),
    p("本平台规则版不替代采购方根据法律法规和项目实际编制的采购文件。若本文件与采购方上传的采购文件不一致，以采购方上传的采购文件为准；公告与本文件不一致的，以平台最终发布的公告为准。"),
  );
  return baseDocument(body, "采购文件主体（平台规则版）", "云境OS采购文件主体（平台通用规则）");
}

async function buildBidFormatDoc(data: FilePackData): Promise<Document> {
  const blankRows = Array.from({ length: 8 }, () => Array.from({ length: 10 }, () => ""));
  const body: Array<Paragraph | Table> = [
    title("投标文件格式与声明模板（参考）"),
    subtitle(`采购需求编号：${data.reference}　｜　版本：v${data.versionNo}　｜　采购方：${data.buyerOrgName}`),
    callout("本模板由云境OS平台提供，供供应商编制响应文件时参考。供应商应按采购公告、采购文件和附件的要求提交响应文件；本模板内容与采购文件不一致的，以采购文件为准。"),
    heading("一、投标函（格式）"),
    p(`致：${data.buyerOrgName}`),
    p(`我方已认真阅读《${data.title}》采购文件及其全部附件，完全理解并接受采购文件的各项要求，现按采购文件要求提交响应文件。`),
    p("1. 含税总报价：币种________；金额________元（大写：________________）。"),
    p("2. 报价有效期：________日；交货期/服务期：________；质保期：________。"),
    p("3. 我方承诺所提交的全部资料真实、合法、有效，愿意按采购文件和合同约定履行义务。"),
    p("投标人名称（盖章）：________________"),
    p("法定代表人或授权代表（签字）：________________"),
    p("日期：______年____月____日"),
    heading("二、报价汇总表"),
    gridTable(["项目", "内容"], [
      ["采购需求编号", data.reference],
      ["供应商名称", ""],
      ["含税总报价（币种/金额）", ""],
      ["交货期/服务期", ""],
      ["质保期", ""],
      ["报价有效期", ""],
      ["联系人及电话", ""],
    ], [2600, 6400]),
    heading("三、分项报价表"),
    p("供应商应按采购清单逐项填写；分项合计与总价不一致时，以分项合计为准。", { color: MUTED_COLOR, size: 19 }),
    gridTable(
      ["序号", "品名", "规格型号/参数", "单位", "数量", "不含税单价", "税率", "含税单价", "含税合价", "备注"],
      blankRows,
      [420, 1100, 1500, 500, 650, 900, 550, 900, 1000, 1080],
    ),
    heading("四、法定代表人授权委托书（格式）"),
    p("本人________（法定代表人姓名）系________（供应商名称）的法定代表人，现授权________（被授权人姓名）为本公司的合法代理人，参加《" + data.title + "》（采购需求编号：" + data.reference + "）的投标活动，并以本公司名义处理与本项目有关的一切事务。"),
    p("本授权委托书自签署之日起生效，有效期至本项目投标活动结束。"),
    p("法定代表人（签字）：________________"),
    p("被授权人（签字）：________________　身份证号/护照号：________________"),
    p("供应商名称（盖章）：________________　日期：________________"),
    heading("五、供应商资格声明"),
    p("我方声明："),
    bullet("具有独立承担民事责任的能力，在中华人民共和国境内依法注册（或按采购文件要求具有相应注册地）；"),
    bullet("具有良好的商业信誉和健全的财务会计制度；具有履行合同所必需的设备和专业技术能力；"),
    bullet("有依法缴纳税收和社会保障资金的良好记录；"),
    bullet("参加采购活动前三年内，在经营活动中没有重大违法记录；"),
    bullet("未被列入失信被执行人、重大税收违法失信主体、政府采购严重违法失信行为记录名单；"),
    bullet("符合采购文件规定的特定资格条件，且不存在采购文件规定的禁止参与情形。"),
    heading("六、无重大违法记录及诚信承诺书"),
    p("我方承诺：参加本次采购活动前三年内，在经营活动中无重大违法记录；未处于被责令停业、财产被接管/冻结或破产状态；不与其他供应商串通报价，不向采购方、采购代理机构或评审人员提供不正当利益。如有虚假，愿承担相应法律责任。"),
    heading("七、合规承诺书"),
    p("我方承诺遵守与本次采购有关的出口管制、经济制裁、反商业贿赂、数据保护、网络安全、安全生产及环境保护法律法规；所供产品或服务不侵犯第三方知识产权，不含有法律法规禁止/限制的有害物质；涉及危险品、医疗器械、军民两用物项或其他特殊监管要求的，将提供合法有效的许可、备案或检测文件。"),
    heading("八、中小企业声明函（如适用）"),
    p("本公司（联合体）郑重声明：根据《中小企业划型标准规定》，本公司属于________行业，从业人员________人，营业收入________万元，资产总额________万元，属于□中型企业 □小型企业 □微型企业。以上企业，不属于大企业的分支机构，不存在控股股东为大企业的情形，也不存在与大企业的负责人为同一人的情形。"),
    heading("九、联合体或分包情况（如适用）"),
    p("□ 本项目不组成联合体，不分包。"),
    p("□ 本项目组成联合体/拟分包，具体情况及各方资格文件另附。"),
    heading("十、随附资格证明文件清单"),
    bullet("营业执照或有效注册登记证明；"),
    bullet("法定代表人身份证明及授权委托书；"),
    bullet("制造商授权书/经销商授权文件（如采购文件要求）；"),
    bullet("产品检测报告、认证证书、质量/环境管理体系证书（如采购文件要求）；"),
    bullet("同类项目业绩证明、财务资料、纳税及社保资料（如采购文件要求）；"),
    bullet("采购文件要求的其他声明、承诺或证明文件。"),
  ];
  return baseDocument(body, "投标文件格式与声明模板（参考）", "云境OS供应商响应文件格式参考模板");
}

/** 生成供采购方下载填写的《采购需求说明书 / 技术规格书（模板）》 */
export async function buildRequirementSpecTemplate(data: FilePackData): Promise<Buffer> {
  const tText = (key: string): string => {
    const value = translate(key);
    return value === key ? "" : value;
  };
  const body: Array<Paragraph | Table> = [
    title("采购需求说明书 / 技术规格书（模板）"),
    subtitle(`采购需求编号：${data.reference}　｜　版本：v${data.versionNo}　｜　采购方：${data.buyerOrgName}`),
    callout("请采购方根据项目实际情况填写本模板，完成后作为“采购需求说明书”或“技术规格书”附件上传。涉及图纸、BOM、检测报告要求等内容的，可另附相关文件。"),
    heading("项目基本信息"),
    kvTable(commonMeta(data).filter(([k]) => ["项目名称", "采购方", "采购需求编号", "采购方式", "采购品类", "预算", "最高限价", "交货国家", "交付国家", "报价截止", "答疑截止", "供应商类型"].includes(k))),
    heading("一、项目背景和采购目的"),
    ...(data.background?.trim() ? [p(data.background.trim())] : [p("【请填写：项目背景、采购目的和实际用途】", { color: MUTED_COLOR })]),
    heading("二、使用环境或工况"),
    ...(data.usageEnv?.trim() ? [p(data.usageEnv.trim())] : [p("【请填写：使用地点、室内/室外、温湿度、供电、腐蚀、粉尘、防爆、防护等级等】", { color: MUTED_COLOR })]),
  ];
  const sections: Array<[string, string, string]> = [
    ["三、技术规格", "technical", "型号、材质、尺寸、性能、执行标准、配套附件和备件？"],
    ["四、供货范围", "scope", "品名、规格、数量、单位、数量公差或溢短装、标包划分、是否允许部分投标或替代型号、是否允许分包和联合体投标？"],
    ["五、交付和包装", "delivery", "交付地点和期限、分批交付、包装、运输、清关和保险，适用哪些贸易术语，费用由谁承担？是否需要安装、调试、试运行？"],
    ["六、验收和质保", "acceptance", "验收标准、样品和检测报告、质保期和质保金、售后响应、维修和培训？"],
    ["七、供应商资格", "qualification", "许可证、认证、业绩、本地注册、制造商授权，以及分包商或联合体成员的资格要求？"],
    ["八、商务报价", "commercial", "付款条件、税费、运费、报价范围和有效期、报价币种、是否要求分项报价及格式，投标保证金、履约保证金和评标办法？"],
    ["九、合同与进度安排", "contract", "采购组织方式是供应商直签，还是经外贸主体归集出口？预计何时确定供应商、何时签约？"],
    ["十、合规与特殊限制", "restrictions", "安全、环保、危化品、进口限制、保密和现场管理规定？"],
  ];
  for (const [headingText, id, fallback] of sections) {
    const prompt = checklistText(id).trim() || fallback;
    body.push(heading(headingText), p(`【填写提示】${prompt}`, { size: 19, color: MUTED_COLOR }), p("【请填写】", { color: MUTED_COLOR }));
  }
  body.push(
    heading("十一、附件清单"),
    bullet("采购清单（如有）；"),
    bullet("图纸、BOM、样品照片、检测报告要求或其他技术附件（如有）；"),
    bullet("其他需要随采购文件提交的资料。"),
    heading("十二、说明"),
    p("填写完成后，请将本文件以 PDF 或 Word 格式上传至“采购需求说明书”附件类型；如使用本模板，请删除所有“【填写提示】”和未填写的占位内容。"),
  );
  // 原“附件编写提醒”中的术语说明并入需求说明书模板附录，不再单独提供 Word 下载。
  body.push(
    heading(tText("pc_attach_checklist_terms_title") || "附录：常用招投标术语提示"),
    p(tText("pc_attach_checklist_terms_intro") || "以下说明用于帮助理解并写明采购要求，不替代采购公告、采购文件和适用法律。", {
      size: 19,
      color: MUTED_COLOR,
    }),
  );
  for (const term of PROCUREMENT_BIDDING_GLOSSARY) {
    const titleText = tText(term.titleKey);
    const desc = tText(term.descKey);
    if (titleText) body.push(p(`【术语】${titleText}`, { size: 21, bold: true, before: 120, after: 20 }));
    if (desc) body.push(p(desc, { size: 19, color: MUTED_COLOR }));
  }
  return docxBuffer(baseDocument(body, "采购需求说明书 / 技术规格书（模板）", "云境OS采购需求编写模板"));
}

/** 生成采购文件包 ZIP：平台规则、响应格式、采购方附件及文件清单。 */
export async function buildFilePackZip(input: {
  docs: FilePackDoc[];
  attachments: FilePackDoc[];
  reference: string;
  versionNo: number;
  title: string;
  generatedAt?: number;
}): Promise<Buffer> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const manifest: string[] = [
    `采购需求编号：${input.reference}`,
    `项目名称：${input.title}`,
    `版本：v${input.versionNo}`,
    `生成时间：${dateTime(input.generatedAt ?? Math.floor(Date.now() / 1000))}`,
    "",
    "本包包含：",
  ];
  for (const doc of [...input.docs, ...input.attachments]) {
    const filename = doc.filename.replace(/[\\/:*?"<>|]/g, "_");
    zip.file(filename, doc.buffer);
    manifest.push(`- ${filename}`);
  }
  zip.file("00_文件清单.txt", manifest.join("\r\n"));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
