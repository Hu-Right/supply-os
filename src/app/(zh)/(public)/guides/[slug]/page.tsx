// i18n-allow-file: 场景页为中文运营内容（门槛/路径口径需与业务、法务共同审校），不随界面语言切换
/**
 * /guides/[slug] — 场景页（问题 → 门槛 → 路径）
 *
 * @module app/(public)/guides/[slug]
 * @description 与 /guides 的「平台操作指南下载」互补：围绕一个具体处境回答
 *              「我这种情况能不能做、要过哪几关、下一步怎么走」。
 *              内容见 shared/data/guide-scenarios；本文件只负责版式、内链与结构化数据。
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import { jsonLdScript, SITE_ENTITY, WEBSITE_ID } from "@/lib/services/seo/json-ld";
import { GUIDE_SCENARIOS, getGuideScenario } from "@/shared/data/guide-scenarios";

export const dynamicParams = false;
export const revalidate = 86400;

interface Ctx {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams() {
  return GUIDE_SCENARIOS.map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({ params }: Ctx): Promise<Metadata> {
  const { slug } = await params;
  const scenario = getGuideScenario(slug);
  if (!scenario) {
    return { title: "场景指南", robots: { index: false, follow: false } };
  }
  const url = absoluteUrl(`/guides/${scenario.slug}`);
  return {
    title: scenario.seoTitle,
    description: scenario.description,
    alternates: { canonical: url },
    openGraph: {
      title: `${scenario.title} | 云境·国际采购平台`,
      description: scenario.description,
      url,
      type: "article",
      siteName: "云境·国际采购平台",
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: `${scenario.title} | 云境·国际采购平台`,
      description: scenario.description,
      images: [DEFAULT_OG_IMAGE.url],
    },
  };
}

export default async function GuideScenarioPage({ params }: Ctx) {
  const { slug } = await params;
  const scenario = getGuideScenario(slug);
  if (!scenario) notFound();

  const url = absoluteUrl(`/guides/${scenario.slug}`);
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "首页", item: absoluteUrl("") },
        { "@type": "ListItem", position: 2, name: "投标指南", item: absoluteUrl("/guides") },
        { "@type": "ListItem", position: 3, name: scenario.title, item: url },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: scenario.title,
      name: scenario.title,
      description: scenario.description,
      url,
      datePublished: scenario.updatedAt,
      dateModified: scenario.updatedAt,
      inLanguage: "zh-CN",
      author: SITE_ENTITY,
      publisher: { ...SITE_ENTITY, logo: absoluteUrl("/logo.png") },
      mainEntityOfPage: url,
      isPartOf: { "@type": "WebSite", "@id": WEBSITE_ID, name: SITE_ENTITY.name, url: SITE_ENTITY.url },
      about: { "@type": "Thing", name: "国际公共采购" },
      keywords: ["国际公共采购", "联合国采购", "政府采购", "投标资格", "投标流程"],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: scenario.faqs.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: item.a },
      })),
    },
  ];

  return (
    <article className="mx-auto max-w-4xl px-4 py-10 text-sm leading-relaxed text-slate-700">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }}
      />

      <nav aria-label="面包屑" className="mb-6 text-xs text-slate-500">
        <ol className="flex flex-wrap items-center gap-2">
          <li><Link href="/" className="hover:text-teal-700">首页</Link></li>
          <li aria-hidden>/</li>
          <li><Link href="/guides" className="hover:text-teal-700">投标指南</Link></li>
          <li aria-hidden>/</li>
          <li className="max-w-[18rem] truncate text-slate-700" title={scenario.title}>{scenario.title}</li>
        </ol>
      </nav>

      <header className="mb-8 border-b border-slate-200 pb-6">
        <h1 className="text-2xl font-bold leading-snug text-slate-900 sm:text-3xl">{scenario.title}</h1>
        <p className="mt-3 text-slate-600">{scenario.lead}</p>
        <p className="mt-3 text-xs text-slate-400">
          最后核对：{scenario.updatedAt} · 内容以采购机构官方招标文件与平台规则为准
        </p>
      </header>

      <section className="mb-8 rounded-xl border border-teal-200 bg-teal-50/60 p-4">
        <h2 className="text-sm font-bold text-teal-900">先说结论</h2>
        <p className="mt-2 text-slate-700">{scenario.conclusion}</p>
      </section>

      <section className="mb-10 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-900">适合谁</h2>
          <ul className="mt-2 space-y-1.5 text-slate-600">
            {scenario.forWho.map((item) => (
              <li key={item}>· {item}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-900">不适合谁</h2>
          <ul className="mt-2 space-y-1.5 text-slate-600">
            {scenario.notForWho.map((item) => (
              <li key={item}>· {item}</li>
            ))}
          </ul>
        </div>
      </section>

      <div className="space-y-8">
        {scenario.sections.map((section) => (
          <section key={section.heading}>
            <h2 className="text-lg font-bold text-slate-900">{section.heading}</h2>
            {section.paragraphs?.map((p) => (
              <p key={p.slice(0, 24)} className="mt-2 text-slate-600">{p}</p>
            ))}
            {section.bullets && section.bullets.length > 0 && (
              <ul className="mt-2 space-y-1.5 text-slate-600">
                {section.bullets.map((b) => (
                  <li key={b}>· {b}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>

      <section className="mt-10">
        <h2 className="text-lg font-bold text-slate-900">通常要准备的材料</h2>
        <p className="mt-1 text-xs text-slate-400">按公告资格条款取舍，不是每项都强制。</p>
        <ul className="mt-2 space-y-1.5 text-slate-600">
          {scenario.materials.map((m) => (
            <li key={m}>· {m}</li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-bold text-slate-900">常见坑</h2>
        <ul className="mt-2 space-y-1.5 text-slate-600">
          {scenario.pitfalls.map((p) => (
            <li key={p}>· {p}</li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-bold text-slate-900">常见问题</h2>
        <div className="mt-3 space-y-4">
          {scenario.faqs.map((f) => (
            <div key={f.q}>
              <h3 className="font-semibold text-slate-800">{f.q}</h3>
              <p className="mt-1 text-slate-600">{f.a}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-10 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold text-slate-900">下一步</h2>
        <ul className="mt-2 space-y-1.5">
          {scenario.related.map((r) => (
            <li key={r.href}>
              <Link href={r.href} className="font-semibold text-teal-700 hover:underline">
                {r.label} →
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <footer className="mt-8 border-t border-slate-200 pt-4 text-xs text-slate-400">
        <p>
          本文只讲流程与条件，不构成法律意见，也不承诺中标。资质条款、报价规则、截止时间与付款条件，
          一律以采购机构发布的招标文件为准。平台不代投标、不代缴保证金、不代收货款。
        </p>
        <p className="mt-2">
          相关入口：
          <Link href="/procurement" className="mx-1 text-teal-700 hover:underline">全球商机</Link>
          <Link href="/guides" className="mx-1 text-teal-700 hover:underline">全部指南</Link>
          <Link href="/faq" className="mx-1 text-teal-700 hover:underline">常见问题</Link>
        </p>
      </footer>
    </article>
  );
}


