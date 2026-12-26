// i18n-allow-file: ISR SEO 详情页（revalidate=3600），页面文案与 generateMetadata 同为中文口径；本地化需 locale 化路由架构，见 i18n 覆盖报告
/**
 * /procurement/notice/[id] — 公告 SEO 详情页
 *
 * @module app/(public)/procurement/notice/[id]
 * @description 12.7 万公告的自然流量入口：每条公告获得独立路径 + 独立
 *              title/description/OG + JSON-LD，取代 sitemap 中共享 canonical
 *              的 /procurement?notice_id=X 查询参数 URL（全部被搜索引擎视为
 *              /procurement 的重复页）。
 *
 *              模块清单保持原摘要页不变：面包屑、标题、基本信息、公告概况、登录 CTA、
 *              同国家/地区其他公告、该采购方其他公告。仅把其中展示的信息按免费用户
 *              详情页的可见范围与格式对齐（金额带币种、中文采购类型、免费试读片段等）；
 *              不增加详情页的资格条件、相似机会等模块，不泄露完整正文/联系人/附件。
 *
 *              Next 16 的动态路由必须提供 generateStaticParams 才会注册为 ISR。
 *              这里返回空列表：构建期不查库、不预渲染任何公告；dynamicParams=true
 *              让所有公告在首次访问时按需生成，之后进入 ISR 缓存（revalidate=3600）。
 */
import type { Metadata } from "next";
import { cache } from "react";
import type { RowDataPacket } from "mysql2/promise";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext } from "@/lib/db/context";
import { findSeoNotice } from "@/lib/services/notice-v2/seo";
import { loadPublicFreeNoticeView } from "@/lib/services/notice-v2/public-free-view";
import { absoluteUrl } from "@/lib/services/seo/site";
import { SITE_ENTITY, WEBSITE_ID } from "@/lib/services/seo/json-ld";
import { pickDisplayTitle, pickDisplaySummary, pickMetaTitle } from "@/lib/services/notice-public/display";
import { countryParam } from "@/lib/services/seo/country-slug";
import { noticeTypeCodeLabel, noticeTypeKey } from "@/shared/utils/notice-type";
import { countryName } from "@/shared/constants/countries";
import { formatNoticeUTCDate, formatNoticeCstDate, formatNoticeTs, resolveNoticeDeadlineTs } from "@/shared/utils/notice-datetime/format";
import { NoticeBasicInfoCard, NoticeSectionHeader } from "@/features/procurement/components/NoticeBasicInfoCard";
import { toNoticeDetailView } from "@/features/procurement/api/noticeDetailAdapter";
import { buildNoticeTeaser } from "@/shared/utils/text-preview";
import { industryDisplayName } from "@/shared/utils/industry-section";
import { calendarDaysLeftCst, sanitizeEpochSec } from "@/shared/utils/unixTs";
import {
  formatNoticeAmount,
  formatNoticeDeadline,
  formatNoticeDeadlineLocal,
  pickNoticeTitle,
} from "@/shared/utils/noticeDisplay";
import { SERVER_BUNDLES } from "@/core/i18n/bundles";

const ZH = SERVER_BUNDLES.zh.translation;
const tZh = (key: string): string => ZH[key] ?? key;

export const revalidate = 3600;
export const dynamicParams = true;

/**
 * 不能用真实公告列表做构建期参数：CI 构建机没有业务库，且 57 万条全量预渲染会拖垮
 * 构建。空列表 + dynamicParams=true 是 Next 16 文档规定的“全部路径在运行时 ISR”写法。
 * 没有这个导出，revalidate 不会生效，页面会按动态 SSR 返回 private, no-store。
 */
export function generateStaticParams(): Array<{ id: string }> {
  return [];
}

/**
 * 是否已过截止时间（与 sitemap 的 ACTIVE_NOTICE_WHERE 同语义）。
 *
 * 过期公告仍保留 200 + 内容（外链/用户收藏不能 404），但必须 noindex：
 * 否则截止多年的公告会长期被收录，形成大量「已失效」低质页并稀释抓取预算。
 * 截止时间未知（state 非 known / 无值）时按未过期处理，避免误伤。
 */
function isExpired(row: NoticeSeoRow): boolean {
  const ts = resolveNoticeDeadlineTs({
    state: row.deadline_state,
    effectiveTs: row.effective_ts,
  });
  return ts !== null && ts <= Math.floor(Date.now() / 1000);
}

interface NoticeSeoRow extends RowDataPacket {
  id: number;
  notice_id: string;
  reference: string | null;
  title: string;
  /** 中文标题（稀疏译文列；展示层用 pickDisplayTitle 决定是否采用） */
  title_cn: string | null;
  notice_type: string | null;
  agency: string | null;
  agency_full: string | null;
  /** 买家实体 ID（buyer SSOT）；供应商内链块以此为关系键，未归一的公告为 null */
  buyer_id: number | string | null;
  /** 服务表只有 ISO2 国别码，展示名在页面侧用 Intl 推导 */
  country_code: string | null;
  deadline: string | null;
  deadline_ts: number | null;
  deadline_state: string | null;
  deadline_type: string | null;
  effective_ts: number | null;
  deadline_timezone: string | null;
  timezone_source: string | null;
  estimated_value: string | null;
  industry: string | null;
  published_date: string | null;
  /** 最近一次有依据的内容变更（epoch 秒）：首次上架/源站声明修改/已应用变更 */
  content_updated_at: number | null;
  description: string | null;
  /** 中文摘要（同样只在公开 300 字内截断） */
  description_cn: string | null;
  /** SQL LEFT(300) 是否已截断原文（决定概况是否补省略号） */
  description_truncated: number | null;
}

/**
 * 只读新主表 notice（id 语义 = `notice.id`）。
 *
 * 2026-12-03 切换：此前读服务表 notice_public 的 notice_pk，而列表/分享/详情 API 已改用
 * `notice.id`，同一 URL 里两套 id 会 404 或串号；现在全链路统一到 `notice.id`，
 * 与 sitemap 同步切换（两处必须同批改，否则已收录 URL 全部失效）。
 */
const fetchNotice = cache(async function fetchNotice(id: number): Promise<NoticeSeoRow | null> {
  return (await findSeoNotice(getContext().dbPool, id)) as unknown as NoticeSeoRow | null;
});

/** 国别展示：服务表只有 ISO2 码，按中文名渲染 */
function countryLabel(row: NoticeSeoRow): string | null {
  return row.country_code ? countryName(row.country_code, "zh") || null : null;
}

function parseNoticeId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 && id <= 0xffffffff ? id : null;
}

function buildSummary(row: NoticeSeoRow): string {
  const nt = noticeTypeCodeLabel(row.notice_type);
  const parts = [
    row.agency || row.agency_full,
    countryLabel(row),
    nt ? `${nt} 采购公告` : "国际采购公告",
  ].filter(Boolean);
  const head = parts.join(" · ");
  // 中文摘要优先（与公开页正文同一口径），仍只取 160 字进 meta description
  const teaser = pickDisplaySummary(row, 160);
  return teaser ? `${head}. ${teaser}…` : head;
}

/** 相关公告条目（同国别/同买家两块共用）：repo 只回公开面字段 */
interface RelatedNoticeItem {
  id: number | string;
  title: string | null;
  title_cn: string | null;
  deadline_ts: number | string | null;
}

/**
 * 相关公告列表（同国别与同买家两块共用的版式）。
 *
 * 标题中文优先（pickDisplayTitle，与本页 H1 同一规则）——列表是页面的内链出口，
 * 爬虫与 AI 读到的锚文本同样按中文口径收敛。
 */
function RelatedNoticeList({ items }: { items: RelatedNoticeItem[] }) {
  return (
    <ul className="divide-y divide-slate-100 overflow-hidden border border-slate-200 bg-white">
      {items.map((item) => {
        const ts = Number(item.deadline_ts) || 0;
        return (
          <li key={String(item.id)} className="px-5 py-3">
            <Link
              href={`/procurement/notice/${item.id}`}
              className="block text-sm font-semibold leading-snug text-slate-800 hover:text-teal-700"
            >
              {pickDisplayTitle({ title: item.title, title_cn: item.title_cn, notice_pk: item.id })}
            </Link>
            <p className="mt-1 text-xs text-slate-500">
              {ts > 0 ? `截止 ${formatNoticeCstDate(ts)}` : "长期有效"}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id: raw } = await params;
  const id = parseNoticeId(raw);
  // 软 404 修复（2026-11-24）：存在性判断必须发生在 metadata 阶段。
  // 页面正文是流式输出的，等 page 组件里 await 完再 notFound()，200 状态码
  // 已经随 shell 发出去了，搜索引擎/AI 只能看到一个「存在但空」的 200 页。
  if (!id) notFound();
  const row = await fetchNotice(id);
  if (!row) notFound();

  const url = absoluteUrl(`/procurement/notice/${id}`);
  const summary = buildSummary(row);
  const expired = isExpired(row);
  // 中文优先（与内页详情同一规则）；meta title 截 60 字，H1 保留全文
  const displayTitle = pickDisplayTitle(row);
  return {
    title: pickMetaTitle(displayTitle),
    description: summary,
    alternates: {
      canonical: url,
      // 全站单语（ADR-0024）：不再声明 en，避免悬空 hreflang
      languages: {
        "zh-CN": url,
        "x-default": url,
      },
    },
    // 过期公告只去索引、保留链接权重（follow），不再贡献低质收录
    ...(expired ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      title: displayTitle,
      description: summary,
      url,
      type: "article",
      siteName: "云境·国际采购平台",
      ...(row.published_date ? { publishedTime: row.published_date } : {}),
      // 分享卡（og:image）由同目录 opengraph-image.tsx 文件约定生成：1200×630 动态卡，
      // 文件式 metadata 优先级高于这里，故不再写死默认图。
    },
    twitter: {
      card: "summary_large_image",
      title: displayTitle,
      description: summary,
    },
  };
}

export default async function NoticeSeoPage({ params }: PageProps) {
  const { id: raw } = await params;
  const id = parseNoticeId(raw);
  if (!id) notFound();

  const ctx = getContext();
  const [row, freeDetail] = await Promise.all([
    fetchNotice(id),
    loadPublicFreeNoticeView(ctx.dbPool, ctx.benefitSystemRepo, id),
  ]);
  if (!row || !freeDetail) notFound();
  const notice = toNoticeDetailView(freeDetail);
  const expired = isExpired(row);

  const url = absoluteUrl(`/procurement/notice/${id}`);
  const country = countryLabel(row);
  // 国别链接统一用国家码：与 /procurement?country= 的 canonical 逐字一致，
  // 避免同一国别出现「链接写中文名、canonical 写码」的两个 URL
  const countryHref = row.country_code
    ? `/procurement?country=${encodeURIComponent(countryParam(row.country_code))}`
    : null;
  // 中文优先：与免费详情同一取值链（titleCn 优先，其次原文标题）。
  const displayTitle = pickNoticeTitle(notice, "zh") || pickDisplayTitle(row);
  // 截止时间（供 JSON-LD expires 与旧摘要口径使用）。
  const deadlineEpoch = resolveNoticeDeadlineTs({
    state: row.deadline_state,
    effectiveTs: row.effective_ts,
  });
  // 可见信息沿用原标题/基本信息/公告概况结构，但字段格式与免费详情一致。
  const publishDate = notice.publishedTs ? formatNoticeTs(notice.publishedTs) : "-";
  const deadlineText =
    formatNoticeDeadline(
      notice.deadlineTs,
      notice.deadlineType,
      notice.deadlineTimezone,
      "zh",
      tZh,
      notice.timezoneSource,
    ) || tZh("procurement_noDeadline");
  const deadlineLocal = formatNoticeDeadlineLocal(
    notice.deadlineTs,
    notice.deadlineTimezone,
    notice.timezoneSource,
  );
  const deadlineDisplay = deadlineLocal ? `${deadlineText}（${deadlineLocal}）` : deadlineText;
  const bidDeadline = !notice.deadlineType || notice.deadlineType === "bid";
  const daysLeft =
    bidDeadline && notice.deadlineTs != null
      ? calendarDaysLeftCst(Number(notice.deadlineTs) * 1000)
      : null;
  const typeKey = noticeTypeKey(notice.noticeTypeCode);
  const typeLabel = typeKey ? tZh(typeKey) : notice.noticeTypeCode || "-";
  const visibleBuyer = notice.buyerNameCn || notice.buyerName || tZh("procurement_buyerUnavailable");
  const budgetText = formatNoticeAmount(notice.estimatedValue, notice.currencyCode, "zh");
  // 免费详情默认给平台整理试读，没有整理试读时回退官方原文试读；
  // 两者都没有（例如该公告未开启试读）才回退原摘要口径的 300 字公开片段。
  const freePreview = notice.descriptionPreview?.curated ?? notice.descriptionPreview?.original ?? null;
  const fallbackOverview = buildNoticeTeaser(pickDisplaySummary(row, 300), {
    limit: 300,
    truncated: !!Number(row.description_truncated ?? 0),
  });
  const overview = freePreview?.text || fallbackOverview;
  const overviewEllipsis = freePreview?.truncated ? "…" : "";
  // 品目（采购类别）：服务表 industry 是 canonical slug，展示层映射为中文标签。
  const industry = industryDisplayName(notice.industry, "zh");
  // 页面最后一次有依据的内容变更：与 sitemap 的 lastmod 共用 NOTICE_LASTMOD_EXPR，
  // 不再把 last_fetched_at（例行重抓水位）冒充成修改时间。只写进 JSON-LD 供时效判断。
  const lastModifiedEpoch = Math.max(
    sanitizeEpochSec(row.published_ts),
    sanitizeEpochSec(row.content_updated_at),
  );
  const dateModified = lastModifiedEpoch > 0 ? formatNoticeUTCDate(lastModifiedEpoch) : null;
  // 同国家 + 同买家的相关公告互不依赖：并行取，避免两次库往返串行叠加。
  const buyerIdNum = Number(row.buyer_id);
  const [related, buyerRelated] = await Promise.all([
    row.country_code
      ? getContext()
          .notice.detailRepo.findRelatedByCountry(id, row.country_code, 6)
          .catch((err) => {
            console.error("[notice] 相关公告装载失败:", (err as Error).message);
            return [];
          })
      : Promise.resolve([]),
    Number.isFinite(buyerIdNum) && buyerIdNum > 0
      ? getContext()
          .notice.detailRepo.findRelatedByBuyer(id, buyerIdNum, 6)
          .catch((err) => {
            console.error("[notice] 买家相关公告装载失败:", (err as Error).message);
            return [];
          })
      : Promise.resolve([]),
  ]);

  // ── JSON-LD 与页面可见字段一一对应 ──
  // 原则：页面上展示什么，结构化数据就给什么；不凭空加页面没有的实体。
  // 参考编号统一展示站内公告主键 notice.id（与列表/详情同一口径）。
  const noticeNo = String(row.id);
  const buyerName = visibleBuyer || row.agency || row.agency_full || "";
  const noticeTypeLabel = typeLabel === "-" ? noticeTypeCodeLabel(row.notice_type) || "" : typeLabel;
  const deadlineIso = deadlineEpoch ? formatNoticeUTCDate(deadlineEpoch) : null;

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "首页", item: absoluteUrl("") },
        { "@type": "ListItem", position: 2, name: "全球商机", item: absoluteUrl("/procurement") },
        { "@type": "ListItem", position: 3, name: displayTitle, item: url },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: displayTitle,
      name: displayTitle,
      url,
      // 与页面公开摘要同源（中文优先，最多 300 字）。
      description: overview || buildSummary(row),
      // 采购公告是强时效内容：发布日与最后改动日分开给，AI/结果页才能判断「这页是否被更正过」。
      // dateModified 取服务表 updated_at（对账修正后前移），不能再用发布日期——否则改过的公告永远显示「没更新」。
      ...(row.published_date ? { datePublished: row.published_date } : {}),
      ...(dateModified ? { dateModified } : {}),
      // 基本信息表里的字段：编号 / 机构 / 国家 / 类型 / 截止 / 行业
      ...(noticeNo ? { identifier: noticeNo } : {}),
      ...(buyerName ? { mentions: { "@type": "Organization", name: buyerName } } : {}),
      ...(country
        ? {
            spatialCoverage: {
              "@type": "Place",
              name: country,
              ...(row.country_code ? { addressCountry: row.country_code } : {}),
            },
          }
        : {}),
      ...(noticeTypeLabel ? { genre: noticeTypeLabel } : {}),
      ...(deadlineIso ? { expires: deadlineIso } : {}),
      ...(industry ? { about: { "@type": "Thing", name: industry } } : {}),
      // 发布方接回全站实体（json-ld.ts 的 SITE_ENTITY / ORGANIZATION_ID）：
      // 页面自己拼一个不带 @id 的 Organization，AI 看到的是 N 个匿名实体，
      // 无法把「这条公告」与「根 layout 里那张有工商信息的名片」合成同一条链。
      publisher: {
        ...SITE_ENTITY,
        logo: absoluteUrl("/logo.png"),
      },
      mainEntityOfPage: url,
      isPartOf: { "@type": "WebSite", "@id": WEBSITE_ID, name: "云境·国际采购平台", url: absoluteUrl("") },
    },
  ];

  return (
    <article className="mx-auto max-w-4xl space-y-4 py-4">
      {/* JSON-LD 防注入（审查 F43）：标题等来自采集数据，`</script>` 可闭合标签
          执行任意 JS；JSON.stringify 不转义 <，必须替换为 unicode 转义 */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

      {/* 面包屑 */}
      <nav aria-label="面包屑" className="text-sm text-slate-500">
        <ol className="flex flex-wrap items-center gap-2">
          <li><Link href="/" className="hover:text-teal-700">首页</Link></li>
          <li aria-hidden>/</li>
          <li><Link href="/procurement" className="hover:text-teal-700">全球商机</Link></li>
          <li aria-hidden>/</li>
          {country && countryHref && (
            <>
              <li>
                <Link
                  href={countryHref}
                  className="hover:text-teal-700"
                >
                  {country}
                </Link>
              </li>
              <li aria-hidden>/</li>
            </>
          )}
          <li className="max-w-[16rem] truncate text-slate-700" title={displayTitle}>公告 #{row.id}</li>
        </ol>
      </nav>

      {/* 模块清单沿用原摘要页；字段取值与格式与免费用户详情页对齐。 */}
      <header className="space-y-3">
        {expired && (
          <span className="inline-block border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-500">
            已截止
          </span>
        )}
        <h1 dir="auto" className="text-2xl font-bold leading-snug text-slate-900 sm:text-3xl">{displayTitle}</h1>
      </header>

      <NoticeBasicInfoCard
        labels={{
          title: "基本信息",
          reference: "参考编号",
          buyer: "机构",
          country: "国家/地区",
          noticeType: "采购类型",
          publishDate: "发布时间",
          deadline: "截止时间",
          industry: "行业",
          budget: "预算/金额",
          sourcePlatform: "来源平台",
        }}
        reference={noticeNo}
        buyer={visibleBuyer}
        country={country || null}
        noticeType={typeLabel}
        publishDate={publishDate}
        deadline={
          <>
            {deadlineDisplay}
            {daysLeft != null && daysLeft >= 0 ? (
              <span className="ml-2 whitespace-nowrap text-[11px] font-bold text-rose-500">
                {daysLeft === 0 ? "今天截止" : `剩余 ${daysLeft} 天`}
              </span>
            ) : null}
          </>
        }
        industry={industry}
        budget={budgetText || null}
        budgetPlaceholder="预算待定"
      />

      {/* 原摘要页「公告概况」模块不变；内容取免费用户详情页可见的试读片段。 */}
      {overview ? (
        <section className="border border-slate-200 bg-white">
          <NoticeSectionHeader title="公告概况" />
          <div className="relative px-4 py-3 sm:px-5">
            <p dir="auto" className="whitespace-pre-line break-words text-sm leading-7 text-slate-600">
              {overview}{overviewEllipsis}
            </p>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-white to-transparent" />
          </div>
        </section>
      ) : null}

      {/* 原摘要页的登录引导模块不变。 */}
      <section className="flex flex-wrap items-center gap-x-3 gap-y-2 border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800">
        <span className="shrink-0">完整公告内容、联系人与采购文件需登录后查看</span>
        <Link
          href="/procurement"
          className="ml-auto text-amber-700 underline-offset-2 hover:underline"
        >
          搜索全部公告
        </Link>
        <Link
          href={`/procurement/notice/${row.id}/detail?from=${encodeURIComponent(`/procurement/notice/${row.id}`)}`}
          className="rounded bg-amber-500 px-3 py-1.5 font-bold text-white transition-colors hover:bg-amber-600"
        >
          打开公告详情
        </Link>
      </section>

      {/* 相关公告：把单条公告接回同国别关系网，给 AI 与用户「下一步」 */}
      {related.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">同国家/地区的其他公告</h2>
          <RelatedNoticeList items={related as RelatedNoticeItem[]} />
          {country && countryHref && (
            <Link
              href={countryHref}
              className="inline-block text-sm font-semibold text-teal-700 hover:underline"
            >
              查看 {country} 全部公告 →
            </Link>
          )}
        </section>
      )}

      {/* 同买家相关公告（第三条内链轴）：15 万公告页的站内互链出口，用户与爬虫同源可见 */}
      {buyerRelated.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">该采购方的其他公告</h2>
          <RelatedNoticeList items={buyerRelated as RelatedNoticeItem[]} />
        </section>
      )}
    </article>
  );
}
