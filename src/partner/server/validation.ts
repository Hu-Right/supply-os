import { z } from "zod";
import { todayISO } from "@/partner/lib/format";

const blankToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);

export const newDemandSchema = z.object({
  boardId: z.string().trim().min(1, "请选择板块"),
  title: z.string().trim().min(6, "标题至少 6 个字").max(160, "标题最多 160 个字"),
  titleEn: z.string().trim().max(255).optional().default(""),
  purpose: z.enum(["real", "budgeting", "research", "future_plan"]).default("real"),
  internalProjectNo: z.string().trim().max(120).optional().default(""),
  objectTypes: z.array(z.enum(["goods", "engineering", "service", "solution"])).min(1, "请选择采购对象类型").default(["goods"]),
  method: z.enum(["rfq", "rfp", "itb", "eoi"]).default("rfq"),
  usageEnv: z.string().trim().max(2000).optional().default(""),
  supplierQuals: z.string().trim().max(2000).optional().default(""),
  items: z
    .array(
      z.object({
        nameZh: z.string().trim().min(1, "请填写采购标的名称").max(255),
        spec: z.string().trim().max(2000).optional().default(""),
        quantity: z.number().positive("采购数量必须大于 0").finite(),
        qtyUnit: z.string().trim().min(1, "请填写单位").max(30),
      })
    )
    .min(1, "至少填写一条采购明细")
    .max(50),
  category: z.string().trim().min(1, "请选择分类").max(60),
  commodityCode: z.string().trim().regex(/^UGT-\d{2}(?:\d{2}){0,4}$/, "请选择品目"),
  description: z.string().trim().max(6000).optional().default(""),
  buyerName: z.string().trim().min(2, "请填写采购机构").max(200),
  buyerType: z.string().trim().min(1, "请选择机构类型").max(60),
  valueAmount: z.preprocess(
    (v) => (v === "" || v === undefined || v === null ? null : Number(v)),
    z.number().positive("金额必须大于 0").finite().nullable()
  ),
  currency: z.string().trim().min(3).max(3).default("USD"),
  hideBudget: z.boolean().default(false),
  deadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "截止时间格式不对")
    .refine((v) => v > todayISO(), "截止时间必须晚于今天"),
  delivery: z.string().trim().min(2, "请填写交付地点").max(500),
  paymentTerms: z.string().trim().max(500).optional().default(""),
  incoterm: z.string().trim().max(20).optional().default(""),
  incotermPlace: z.string().trim().max(120).optional().default(""),
  incotermVersion: z.string().trim().max(20).optional().default(""),
  fundingSource: z.enum(["", "government", "intl_aid", "self_funded", "other"]).optional().default(""),
  deliveryCity: z.string().trim().max(120).optional().default(""),
  installNeeds: z.array(z.enum(["installation", "commissioning", "training"])).optional().default([]),
  batchDelivery: z.boolean().optional().default(false),
  batchNote: z.string().trim().max(500).optional().default(""),
  logisticsNote: z.string().trim().max(2000).optional().default(""),
  supplierType: z.enum(["any", "manufacturer_or_agent", "manufacturer_only"]).optional().default("any"),
  contactDisclosure: z.enum(["none", "org_only", "budget_all"]).optional().default("org_only"),
  allowPartialBid: z.boolean().optional().default(true),
  maxAwardLots: z.string().trim().max(20).optional().default(""),
  qtyTolerance: z.string().trim().max(20).optional().default(""),
  supplierConfirmDate: z.string().trim().max(20).optional().default(""),
  contractDate: z.string().trim().max(20).optional().default(""),
  authorizePublish: z.boolean().optional().default(true),
  contactEmail: z.preprocess(
    blankToUndefined,
    z.string().trim().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "邮箱格式不对").optional()
  ),
  notes: z.string().trim().max(2000).optional().default(""),
  attachments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(255),
        size: z.string().trim().max(40).optional().default(""),
      })
    )
    .max(10)
    .optional()
    .default([]),
});

export type NewDemandParsed = z.infer<typeof newDemandSchema>;

export function firstZodMessage(err: z.ZodError): string {
  return err.issues[0]?.message || "参数不合法";
}
