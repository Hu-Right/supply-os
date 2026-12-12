/**
 * 供应商目录的契约层（行形状 / 排序白名单 / 绕码）
 *
 * @module lib/repos/suppliers/supplier-directory-types
 * @description 从 supplier-directory.repo.ts 拆出：查询行形状、公司候选/认领/绑定主体行、
 *              排序 SQL 白名单与信用代码绕码。纯数据与纯函数，不含数据库访问。
 */
import type { RowDataPacket } from "mysql2/promise";
export interface SupplierDirectoryRow {
  id: number;
  company: string | null;
  country: string | null;
  country_code: string | null;
  /** GB/T 2260 六位码（最深已知层级：省 XX0000 / 市 XXYY00 / 区县 XXYYZZ） */
  region_code?: string | null;
  contact: string | null;
  /** 联系人职务（企业主页展示，公开面已脱敏） */
  position?: string | null;
  phone: string | null;
  email: string | null;
  /** 注册/办公地址（企业主页展示） */
  address?: string | null;
  /** 企业官网（企业主页外链，http(s) 原样展示） */
  website?: string | null;
  products: string | null;
  /** 遗留展示字段（supplier.industry 列已于 2026-10-15 退役）：仅供认领建议占位为 ''，目录/详情不再读 */
  industry?: string | null;
  /** 主行业码（industry_nodes.code，UGT-I- 前缀）；行业面标准口径（industry 自由文本列已退役） */
  industry_code?: string | null;
  certification: string | null;
  /** 注册标识原文（按 credit_code_type 释义：uscc / hk_br / hk_cr / overseas_reg / tax_id / other） */
  credit_code?: string | null;
  /** 注册标识类型（默认 uscc） */
  credit_code_type?: string | null;
  /** 注册标识归一号码（去分隔符转大写，仅查重索引使用，不对外下发） */
  credit_code_norm?: string | null;
  /** 法定代表人（企业主页展示，公开面按需脱敏） */
  legal_rep?: string | null;
  /** 成立时间（DATE，可能为字符串） */
  established_at?: string | Date | null;
  /** 注册资本（DECIMAL 字符串） */
  registered_capital?: number | string | null;
  /** 注册资本币种 */
  currency?: string | null;
  /** 营业执照图片地址（仅用于「已上传」标志，不对公开面下发原 URL） */
  license_url?: string | null;
  /** 认证状态：unverified=未认证 / done=已认证（2026-11 起两态；认证只由认领通过写入） */
  verify_status?: string | null;
  /** 信息完整度/真实性人工审核：unreviewed / reviewed（门户展示门槛） */
  info_review_status?: string | null;
  /** 资料完整度（0-100 加权分：可搜索 45 + 可触达 25 + 可信 20 + 地域 10，后台服务层计算落库） */
  data_quality_score?: number | string | null;
}

/**
 * 供应商品目兴趣（supplier_backbone_interests）展示行
 *
 * 与 supplier.products 自由文本互补：这里给的是带 UGT 码的「平台归类」，
 * 用于画像页辅助展示、筛选与撮合，不替代供应商原文产品明细。
 */
export interface SupplierBackboneInterestRow {
  code: string;
  /** 品目名（原文 `中文 (English)` 形态） */
  name: string;
  level: number;
  level2_id: number | null;
  /** L2 大类（用于画像页分组；节点缺失时为空） */
  l2_code: string | null;
  l2_name_zh: string | null;
  l2_name_en: string | null;
  /** 完整路径原文（`A > B > C`，每段 `中文 (English)`） */
  path_text: string | null;
  confidence: number | string | null;
  weight: number | string | null;
  is_primary: number;
}

/**
 * 诊断入口「是不是这家公司」弹窗的候选行。
 * 字段集是安全红线（规范 N9）：只允许识别性字段，**绝不能包含**
 * contact / phone / email / address / license_url，否则一个尚未
 * 验证身份的地推现场用户就能把别人企业的联系方式看走。
 */
export interface CompanyCandidateRow extends RowDataPacket {
  id: number;
  company: string | null;
  region_code: string | null;
  established_at: string | null;
  legal_rep: string | null;
  credit_code: string | null;
  verify_status: string | null;
  info_review_status: string | null;
  /** 该主体是否有 status='pending' 的认领（**关系派生**，supplier_claims 的 EXISTS 片段；
   *  供应商行上的 claim_status 列已退役，ADR-0017） */
  claim_pending: number;
  /** 是否已被**其他**用户/账户绑定（users.supplier_id 命中且非当前用户）；0/1 */
  bound: number;
  /** 是否绑定在**当前用户**名下（自己的主体，诊断写权闸口放行的那类）；0/1 */
  mine: number;
}

/** 认领归属细查结果（getClaimOwnership 的返回结构） */
export interface ClaimOwnership {
  /** 当前用户自己已绑定该主体（即归属人） */
  selfBound: boolean;
  /** 其他账户已绑定该主体（已归属，无法再认领） */
  boundByOther: boolean;
  /** 该主体处于认领处理中（supplier_claims 存在 status='pending'，排他期内；
   *  claim_status 列已退役，改为关系派生，ADR-0017） */
  claimPending: boolean;
}

/** 账号绑定主体行（findBoundSubjectByUserId 的返回结构；排他判定与服务端文案共用）。
 *  只取排他判定所需列：认领待核已改为关系派生（supplier_claims），不再读 supplier.claim_status。 */
export interface BoundSubjectRow extends RowDataPacket {
  id: number;
  company: string | null;
  verify_status: string | null;
}

/**
 * 排序白名单：只收录能真正兑现的项，排序表达式不得来自用户输入。
 * ★ 必须是 Map 而不是对象字面量：下标取值的对象会把原型链上的键（constructor /
 *   __proto__ / toString / valueOf）一并「命中」，那些值是函数，直接拼进 ORDER BY
 *   就是语法错误，而路由的 try/catch 会把它吐成空列表——白名单形同被绕过。
 */
export const SORT_ORDERS = new Map<string, string>([
  ["newest", "s.id DESC"],
  ["completeness", "s.data_quality_score DESC, s.id DESC"],
]);
export const DEFAULT_SORT = "newest";

/** 统一社会信用代码绕码：前 4 + **** + 后 4；短于 8 位只输出全绕码，不回原文 */
export function maskCreditCode(value: string | null | undefined): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (v.length <= 8) return "****";
  return `${v.slice(0, 4)}****${v.slice(-4)}`;
}

