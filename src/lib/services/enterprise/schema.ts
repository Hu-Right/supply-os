/**
 * 企业信息保存的请求体 schema（PUT/POST 共用）
 *
 * @module lib/services/enterprise/schema
 * @description 从 /api/user/enterprise 路由拆出：字段白名单、日期/注册资本预处理、
 *              注册标识类型、行业码格式。纯校验，不含业务。
 */
import { z } from "zod";
import { normalizeEstablishedAt, normalizeRegisteredCapital } from "@/shared/utils/enterprise-fields";
import { REGISTRATION_ID_TYPES } from "@/shared/constants/registration-id";
import { isIndustryCode } from "@/shared/constants/industry-code";
/** 企业信息填写/编辑 body：全部可选字符串，键为 supplier 列名 */
export const enterpriseBodySchema = z.object({
  company: z.string().max(200).optional(),
  country: z.string().max(100).optional(),
  country_code: z.string().max(5).optional(),
  province: z.string().max(50).optional(),
  city: z.string().max(50).optional(),
  address: z.string().max(500).optional(),
  contact: z.string().max(100).optional(),
  position: z.string().max(100).optional(),
  phone: z.string().max(60).optional(),
  email: z.string().max(150).optional(),
  website: z.string().max(255).optional(),
  legal_rep: z.string().max(50).optional(),
  // 成立日期：DB DATE；GET 回填是 ISO 串（24 字符），前端保存前会归一，服务端再兜一层
  // （旧客户端/直接 API 调用仍可能送 ISO、斜杠或中文写法），非法值给中文提示而不是裸 zod 文案。
  established_at: z.preprocess(
    (v) => (v === undefined ? undefined : normalizeEstablishedAt(v)),
    z.union([
      z.literal(""),
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "成立日期请填写有效日期（如 2015-06-01）"),
    ]).optional(),
  ),
  // 注册资本：DB DECIMAL(16,2) 且元口径；表单允许「500万元」，服务端按单位换算成元后落库（不带单位即视作元）
  registered_capital: z.preprocess(
    (v) => (v === undefined ? undefined : normalizeRegisteredCapital(v)),
    z.union([
      z.literal(""),
      z.string().regex(/^\d{1,14}(?:\.\d{1,2})?$/, "注册资本请填写数字（可带“万元”，如 500万元）"),
    ]).optional(),
  ),
  // 注册标识原文：按 credit_code_type 释义（uscc / 香港 BR·CR / 海外注册号 / 税号 / 其他）
  credit_code: z.string().max(64).optional(),
  /** 注册标识类型；缺省 uscc（旧客户端/直接 API 不带该键时保持原语义） */
  credit_code_type: z.enum(REGISTRATION_ID_TYPES).optional(),
  // certification（资质认证）已于 2026-11-19 停写：证书唯一事实源是能力档案，
  // 存量文本由迁移 057 转入 enterprise_capability_items；前端表单也不再提交该键。
  products: z.string().max(500).optional(),
  /** 营业执照鉴权 URL；null/"" 表示移除。不在 EDITABLE_COLUMNS，由保存端单独协调。 */
  license_url: z.string().max(600).nullish(),
  /**
   * 主营品目自报：品目骨架 UGT 节点码集合（2~5 级）。仅当 key 存在时协调 self_report 落点；
   * 空数组即清空全部自报。服务端只认当前绑定 supplierId，绝不接受前端透传主体。
   */
  commodity_nodes: z.array(z.string().max(24)).max(60).optional(),
  /**
   * 所属行业（UGT-I 行业树，与品目的 UGT 骨架树是两套分类）：
   * 空串=清空自报；未携带=不改。写入走 saveSupplierIndustrySelfReport（同步行业挂靠）。
   */
  industry_code: z
    .string()
    .max(40)
    .refine((v) => v === "" || isIndustryCode(v), "行业码格式不正确（应为 UGT-I-*）")
    .optional(),
});

export type EnterpriseBody = z.infer<typeof enterpriseBodySchema>;

