// i18n-allow-file: SEO 流程说明区按 ADR-0024 口径固定中文硬编码；交互区文案仍走客户端 i18n
/**
 * /rfq 服务端直出的「七步流程」区（AI 爬虫与未登录用户同一份可见）
 *
 * @module app/(public)/rfq/process-section
 * @description 2026-12-05 从 page.tsx 拆出：Next 16 的页面类型校验只允许 page 导出
 *              default/metadata 等约定成员，把可测试的版式组件留在 page 里会让
 *              `tsc --noEmit`（含 .next/types）报 “Property 'RfqProcessSection' is
 *              incompatible with index signature”。拆成独立模块后页面与契约测试都稳定。
 *
 *              流程口径与 FlowStepper 的 pc_flow_s1~s7 逐字一致，两处改动须同步；
 *              HowTo 结构化数据只描述页面已展示的事实（ADR-0023 边界内）。
 */
import { jsonLdScript } from "@/lib/services/seo/json-ld";

/** 七步流程：与 FlowStepper（pc_flow_s1~s7）同口径；步骤说明以平台实际行为为准，不编造 */
export const RFQ_STEPS: Array<{ name: string; text: string }> = [
  { name: "填写采购公告", text: "采购方按公告章节填写项目概况、采购文件、资格要求和报价安排。" },
  { name: "确认版本", text: "核对并确认采购公告与采购文件版本。" },
  { name: "生成授权书", text: "系统按确认版本自动生成发布授权书文本。" },
  { name: "盖章签署", text: "采购方签字盖章并上传授权书。" },
  { name: "平台审核", text: "平台对采购主体、公告完整性、采购文件、采购规则与合规风险进行初审和复核。" },
  { name: "确认发布", text: "审核通过后先进入待发布，采购方确认后才正式发布。" },
  { name: "已发布", text: "生成正式采购编号与公告，开放供应商查看、提问和报价。平台发布不等于法定招标公告，也不代表已完成评审或中标。" },
];

/** HowTo 结构化数据：只描述页面上已展示的七步（ADR-0023：不引入页面外事实） */
export function howToJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: "云境采购需求发布（RFQ）七步流程",
    description: "采购方在云境平台提交采购需求，经平台形式审核后发布的完整流程。平台发布不等于法定招标公告，也不代表已完成评审或中标。",
    step: RFQ_STEPS.map((s, i) => ({
      "@type": "HowToStep",
      position: i + 1,
      name: s.name,
      text: s.text,
    })),
  };
}

/**
 * 服务端直出的流程说明区（AI 与未登录用户同一份可见）。
 * 单独导出供版式契约测试断言七步口径与 HowTo 结构。
 */
export function RfqProcessSection() {
  return (
    <section aria-labelledby="rfq-process-title" className="border-t border-slate-200 bg-white px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <h2 id="rfq-process-title" className="text-lg font-extrabold text-slate-900">
          采购需求发布（RFQ）七步流程
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          云境采购需求发布（RFQ）面向有真实采购需求的企业与机构：完成主体认证后，按公告章节填写采购需求，提交后由平台进行形式审核，
          审核通过后由采购方确认发布并生成正式编号。平台发布不等于法定招标公告，也不代表已完成评审或中标。全流程共七步：
        </p>
        <ol className="mt-4 space-y-2">
          {RFQ_STEPS.map((s, i) => (
            <li key={s.name} className="flex gap-2 text-sm leading-6 text-slate-700">
              <span className="shrink-0 font-bold text-teal-700">{i + 1}.</span>
              <span>
                <strong className="text-slate-900">{s.name}</strong>
                <span className="text-slate-500">——{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(howToJsonLd()) }} />
      </div>
    </section>
  );
}
