/**
 * Root Layout — Next.js App Router
 *
 * 静态 layout：不调用 headers()/cookies()，确保子页面 ISR/SSG 生效。
 * 语言决议由 middleware.ts（根目录）处理：
 *   - middleware 从 Cookie / Accept-Language 解析语言，写入 x-locale 请求头
 *   - 客户端 LocaleProvider.detectLocale() 读取 Cookie
 *   - 客户端 setLocale() 切换语言并持久化到 Cookie
 *
 * <html lang/dir> 使用静态默认值，客户端 useEffect 会同步更新。
 */
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "../globals.css";
import { getLocaleDir } from "@/core/i18n/bundles";
import { BROWSER_TITLE, BROWSER_TITLE_TEMPLATE } from "@/lib/i18n/metadata";
import { SITE_URL, absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/services/seo/site";
import { organizationJsonLd, WEBSITE_ID } from "@/lib/services/seo/json-ld";
import Providers from "../providers";

export const metadata: Metadata = {
  // openGraph / twitter 里的相对路径图片靠它解析为绝对 URL；
  // 不设时 Next 会回落到 http://localhost:3039，分享卡片的 og:image 全部失效。
  // SITE_URL 是全站域名单一事实源（src/lib/services/seo/site.ts）。
  metadataBase: new URL(SITE_URL),
  // 审核口径：浏览器标签页标题「网站名在前」，全站每个页面都成立。
  //   default  —— 未声明页面名的段（首页与各大入口页）用三段式全站品牌标题；
  //   template —— 子页面只写页面名，Next 自动拼成「云境·国际采购平台 | 页面名」。
  // 两者均来自单一事实源 src/lib/i18n/metadata.ts，不得在页面里重复拼网站名。
  title: {
    default: BROWSER_TITLE.zh,
    template: BROWSER_TITLE_TEMPLATE,
  },
  description: "云境·国际采购平台：联合国及全球政府采购公告搜索、供应商目录、CRM 客户管理、投标服务、学习培训一站式平台。助力中国企业连接全球采购机遇。",
  keywords: ["云境", "国际采购", "政府采购", "联合国采购", "供应商管理", "招标", "投标", "CRM", "海外展厅", "UN procurement", "global sourcing"],
  // ★ 站点级 canonical **不在根 layout 声明** ★
  //
  // metadata 是按字段「浅合并 + 继承」的：页面没写 alternates，就整块继承父级 layout 的
  // （node_modules/next/dist/docs/01-app/03-api-reference/04-functions/generate-metadata.md
  //   § "Inheriting fields"）。这里一旦写 canonical: "/"，所有没自己声明 canonical 的页面
  // 都会输出 <link rel="canonical" href="https://osneosmart.com/">——等于告诉搜索引擎
  // 「本页是首页的副本」，与 sitemap 的「请收录本页」直接打架。
  //
  // 2026-12-05 修复前受影响的是 7 个仍在 /sitemap/static.xml 里的页面：
  // /terms /privacy /copyright /refund-policy /account-cancellation /notice-source /complaint。
  //
  // 正确默认是「不输出 canonical」——搜索引擎按自指处理。首页与各国别/详情页
  // 各自在 generateMetadata 里声明 self-canonical，谁需要谁写。
  // 站点图标：标签页用透明底 favicon（深色浏览器主题下不出现白框），
  // PWA/主屏图标（manifest 里的 white 版）与 iOS 图标保留白底（系统合成需要不透明底）。
  icons: {
    icon: [
      { url: "/icons/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-48.png", sizes: "48x48", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.json",
  openGraph: {
    title: "云境·国际采购平台",
    description: "联合国及全球政府采购公告搜索、供应商目录、CRM、投标服务、学习培训。助力中国企业连接全球采购机遇。",
    url: absoluteUrl("/"),
    // 社交平台不接受 SVG/过小尺寸；统一 1200×630 JPG（微信/Twitter/Facebook 均可渲染）
    images: [DEFAULT_OG_IMAGE],
    type: "website",
    siteName: "云境·国际采购平台",
    locale: "zh_CN",
  },
  twitter: {
    card: "summary_large_image",
    title: "云境·国际采购平台",
    description: "联合国及全球政府采购公告搜索、供应商目录、CRM、投标服务一站式平台。",
    images: [DEFAULT_OG_IMAGE.url],
  },
  verification: {
    other: {
      "baidu-site-verification": "codeva-HYzdZMEKJb",
    },
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0f766e", // teal-700 品牌色
};

// 静态默认 locale —— 不调用 headers()/cookies()，保证 ISR/SSG 生效
// 主要客户为中文用户，默认使用中文
const DEFAULT_LOCALE = "zh";
const DEFAULT_DIR = getLocaleDir(DEFAULT_LOCALE);

// JSON-LD 结构化数据（Organization + WebSite），搜索引擎爬虫可直接读取
const jsonLd = {
  organization: organizationJsonLd(),
  website: {
    "@context": "https://schema.org",
    "@type": "WebSite",
    // 与各页 isPartOf 共用的稳定实体 ID（json-ld.ts 的 WEBSITE_ID）
    "@id": WEBSITE_ID,
    name: "云境·国际采购平台",
    url: SITE_URL,
    description: "外贸员的全球采购订单雷达 — 联合国、世界银行、各国政府招标信息一站式搜索与管理", // i18n-allow: JSON-LD 结构化数据，同上
    // SEO 只存在中文内容面；界面 i18n（Cookie 切 UI 语言）不产生可索引的多语言页面。
    // 此前声明六种语言会向搜索引擎/AI 传达错误的内容语言信号（ADR-0024）。
    inLanguage: ["zh-CN"],
    potentialAction: {
      "@type": "SearchAction",
      target: `${SITE_URL}/procurement?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // 内联脚本会给 <html> 加 js 类（首帧防闪），服务端没有这个类，水合时不比对 html 属性
    <html lang={DEFAULT_LOCALE} dir={DEFAULT_DIR} suppressHydrationWarning>
      <head>
        {/* 预加载 iconfont woff2 字体（关键渲染路径，消除 FOIT/FOUT 延迟） */}
        <link rel="preload" href="/fonts/iconfont.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        {/* JSON-LD 结构化数据：搜索引擎可直接读取（替代旧的 react-helmet-async 方案） */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd.organization) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd.website) }} />
      </head>
      <body className="antialiased">
        {/* 首帧防闪：JS 可用时给 <html> 加 js 类，数字墙在「水合归零」前先隐藏，
            避免用户先看到服务端终值、再跳回 0 的闪跳（无 JS 时该类不存在，数字照常可见）。 */}
        <script
          dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }}
        />
        {/* 百度统计 — 使用 next/script 避免 React "script tag in component" 警告 */}
        <Script id="baidu-analytics" strategy="afterInteractive">
          {`var _hmt=window._hmt||[];(function(){var hm=document.createElement("script");hm.src="https://hm.baidu.com/hm.js?77563025070521ff9535623fe9f96747";var s=document.getElementsByTagName("script")[0];s.parentNode.insertBefore(hm,s);})();`}
        </Script>
        {/* 百度链接自动推送 */}
        <Script src="https://zz.bdstatic.com/linksubmit/push.js" strategy="afterInteractive" />
        {/* Skip Navigation — 键盘/屏幕阅读器用户可直接跳到主内容区 (WCAG 2.4.1) */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-primary-600 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white focus:shadow-lg"
        >
          Skip to main content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
