// i18n-allow-file: 投标指南为中文运营内容（各平台操作口径需与业务/法务共同审校），不随界面语言切换
/**
 * /guides — 投标平台操作指南（下载列表）
 *
 * @description 一栏两件事：告诉用户「哪个网站要注册/投标」，并给该网站的指南文件。
 *              数据来自后台维护的 `bidding_guide` 表（门户只读 status=1），
 *              文件字节在 `upload_files`，走 `/api/guides/{id}/file` 下载。
 *
 *              为什么不显示正文：2026-12-05 产品口径——指南以文件交付，网页只做入口与下载，
 *              形态是「资料下载区」而不是内容页。因此本页不依赖 PDF 抽文，也没有详情页。
 *
 *              降级口径：库不可用时显示「暂时不可用」，不渲染空列表冒充「没有指南」。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import { jsonLdScript, SITE_ENTITY, WEBSITE_ID } from "@/lib/services/seo/json-ld";
import { listPublishedGuides } from "@/lib/services/guides";
import { GUIDE_SCENARIOS } from "@/shared/data/guide-scenarios";
import GuideBuyButton from "./buy-button";

// 价格与上下架会变：1 小时缓存会让「刚标价」在门户上显示成「免费下载」，降到 60 秒
// （列表行数少、单次查询是主键级扫描，代价可忽略）
export const revalidate = 60;

export const metadata: Metadata = {
  title: "各国投标平台操作指南：注册、资质与投标流程",
  description:
    "联合国 UNGM、世界银行、欧盟 TED、英国 Find a Tender 等采购平台的注册、资质与投标操作指南，可下载对照使用。",
  alternates: { canonical: absoluteUrl("/guides") },
  openGraph: {
    title: "各国投标平台操作指南 | 云境·国际采购平台",
    description: "按网站整理注册、资质与投标操作指南，支持下载。",
    url: absoluteUrl("/guides"),
    type: "website",
    siteName: "云境·国际采购平台",
    images: [DEFAULT_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "各国投标平台操作指南 | 云境·国际采购平台",
    description: "按网站整理注册、资质与投标操作指南，支持下载。",
    images: [DEFAULT_OG_IMAGE.url],
  },
};

const STEPS: Array<{ title: string; body: string }> = [
  {
    title: "先确认平台与你的主体是否匹配",
    body: "不同平台对注册地、企业性质、是否需要当地代理或本地税号的要求不同。主体不匹配的，投了也不受理——这一步比写标书更值得先花时间。",
  },
  {
    title: "再看资质与文件要求",
    body: "营业执照、财务证明、业绩记录、制造商授权、各类认证通常需要提前准备与公证，临到截止日再补来不及。",
  },
  {
    title: "回站内查该平台的在招公告",
    body: "指南讲流程，公告给具体机会。看完操作路径后，回到全球商机页按国家、品目、截止时间筛选，判断哪些标值得投。",
  },
];

const FAQS: Array<{ q: string; a: string }> = [
  { q: "这些投标指南怎么收费？", a: "单篇购买，一次付费长期可下载。价格标在每个指南旁，不包含在会员权益里；购买后该篇一直可下载，不再重复收费。" },
  {
    q: "指南多久更新一次？",
    a: "平台规则变化时更新，每条记录都标注「最后核对」日期。所有内容以平台官方说明与招标文件为准。",
  },
  {
    q: "指南能代替官方招标文件吗？",
    a: "不能。指南只讲操作路径与常见注意事项，资质条款、报价规则、截止时间一律以招标文件（ITB/RFP）和平台官方说明为准。",
  },
  {
    q: "为什么有的平台只有指南、没有公告？",
    a: "公告覆盖取决于来源接入情况。没有接入的平台只提供操作说明，不承诺能检索到该平台的全部机会。",
  },
];

function fmtSize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default async function GuidesPage() {
  const guides = await listPublishedGuides();

  const pageJsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "各国投标平台操作指南",
    url: absoluteUrl("/guides"),
    // isPartOf 指向 WebSite（本页归属的是「云境这个站」，不是「云境这家公司」）
    isPartOf: { "@type": "WebSite", "@id": WEBSITE_ID, name: SITE_ENTITY.name, url: SITE_ENTITY.url },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: guides?.length ?? 0,
      itemListElement: (guides ?? []).map((g, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: g.name,
        ...(g.url ? { url: g.url } : {}),
      })),
    },
  };

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQS.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };

  /** 场景页（问题→门槛→路径）列表：给站内用户与 AI 一条明确的「按处境找答案」入口 */
  const scenarioListJsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "按处境找答案",
    itemListElement: GUIDE_SCENARIOS.map((s, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: s.title,
      url: absoluteUrl(`/guides/${s.slug}`),
    })),
  };

  return (
    <article className="mx-auto max-w-4xl px-4 py-10 text-sm leading-relaxed text-slate-700">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript([pageJsonLd, faqJsonLd, scenarioListJsonLd]) }}
      />

      <header className="mb-8 border-b border-slate-200 pb-6">
        <h1 className="text-2xl font-bold text-slate-900">投标平台操作指南</h1>
        <p className="mt-3 text-slate-600">
          各国政府采购、联合国机构和国际组织各有自己的采购门户：注册主体要求、资质文件、
          报价规则、截止时间的时区口径都不相同，而且
          <strong className="font-semibold text-slate-800">发布公告的网站和真正投标的网站经常不是同一个</strong>
          。本栏按网站整理操作指南，可下载对照使用。
        </p>
        <p className="mt-3 text-slate-600">
          指南只讲「怎么在这个网站投标」，不讲「有哪些标」——具体机会在全球商机页检索。
          所有资质条款、报价规则与截止时间，最终以该网站发布的招标文件为准。
        </p>
      </header>

      {/* 场景页入口：按「我这种情况怎么办」组织，与下面的平台操作指南/下载互补 */}
      <section className="mb-10">
        <h2 className="text-lg font-bold text-slate-900">按处境找答案</h2>
        <p className="mt-1 text-xs text-slate-500">
          不按平台、按你现在的处境看：能不能做、要过哪几关、下一步怎么走。
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {GUIDE_SCENARIOS.map((s) => (
            <Link
              key={s.slug}
              href={`/guides/${s.slug}`}
              className="rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-teal-300 hover:bg-teal-50/30"
            >
              <p className="font-bold text-slate-900">{s.title}</p>
              <p className="mt-1 text-xs leading-5 text-slate-500">{s.excerpt}</p>
              <p className="mt-2 text-xs font-semibold text-teal-700">阅读 →</p>
            </Link>
          ))}
        </div>
      </section>

      <section className="mb-10">
        <h2 className="mb-4 text-lg font-bold text-slate-900">投之前先走这三步</h2>
        <ol className="space-y-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="font-semibold text-slate-800">
                {index + 1}. {step.title}
              </p>
              <p className="mt-1 text-slate-600">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-bold text-slate-900">指南下载</h2>
        <p className="mb-4 text-xs text-slate-500">
          按「最后核对」日期维护；标为发布站的网站只发布公告，投标通常要去对应的投标站。
        </p>

        {guides === null ? (
          <p className="rounded-xl border border-slate-200 bg-white p-4 text-slate-500">
            指南列表暂时不可用，请稍后再试。
          </p>
        ) : guides.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-4 text-slate-500">
            操作指南正在整理中，上线后会出现在这里。
          </p>
        ) : (
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {guides.map((g) => (
              <li key={g.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-800">{g.name}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-500">
                      {g.roleLabel}
                    </span>
                  </div>
                  {g.remark ? <p className="mt-1 text-xs text-slate-600">{g.remark}</p> : null}
                  <p className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    {g.url ? (
                      <a
                        href={g.url}
                        target="_blank"
                        rel="noreferrer nofollow"
                        className="text-teal-700 hover:underline"
                      >
                        {g.url}
                      </a>
                    ) : null}
                    {g.verifiedAt ? <span>最后核对 {g.verifiedAt}</span> : null}
                  </p>
                </div>

                <div className="shrink-0">
                  {!g.hasFile ? (
                    <span className="text-xs text-slate-400">指南待补充</span>
                  ) : g.priceCents > 0 ? (
                    <GuideBuyButton guideId={g.id} guideName={g.guideTitle || g.name} priceCents={g.priceCents} currency={g.currency} />
                  ) : (
                    <a
                      href={`/api/guides/${g.id}/file`}
                      className="inline-flex items-center gap-1 rounded-lg border border-teal-600 px-3 py-1.5 text-xs font-bold text-teal-700 transition-colors hover:bg-teal-50"
                    >
                      免费下载
                      {g.fileSize ? <span className="font-normal text-teal-600">({fmtSize(g.fileSize)})</span> : null}
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mb-10">
        <h2 className="mb-4 text-lg font-bold text-slate-900">常见问题</h2>
        <dl className="space-y-4">
          {FAQS.map((faq) => (
            <div key={faq.q} className="rounded-xl border border-slate-200 bg-white p-4">
              <dt className="font-semibold text-slate-800">{faq.q}</dt>
              <dd className="mt-1 text-slate-600">{faq.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <footer className="border-t border-slate-200 pt-6 text-xs text-slate-500">
        <p>
          指南涉及的公告来自各网站公开发布渠道，来源、覆盖范围与使用边界见
          <Link href="/notice-source" className="mx-1 text-teal-700 hover:underline">
            标讯来源与使用说明
          </Link>
          。有具体平台的疑问，可
          <Link href="/contact" className="mx-1 text-teal-700 hover:underline">
            联系我们
          </Link>
          。
        </p>
      </footer>
    </article>
  );
}

