// i18n-allow-file: 法律文本（标讯来源声明）以中文法律版为准，翻译需法务审校，不随界面语言切换
/**
 * /notice-source — 标讯来源与使用声明
 */
import type { Metadata } from "next";
import { LegalPageContent } from "../legal-page";
import { absoluteUrl, pageSocialMetadata } from "@/lib/services/seo/site";

const TITLE = "数据来源、覆盖国家与更新频率";
const DESCRIPTION =
  "云境·国际采购平台的标讯来源清单、覆盖国家和地区、数据更新频率、准确性说明与官方投标渠道。";

export const metadata: Metadata = {
  // 2026-12-05：标题改为搜索词口径（词表 L1「数据来源 / 数据更新频率 / 数据覆盖多少个国家」）
  title: TITLE,
  description: DESCRIPTION,
  // self-canonical 必须逐页声明，不能靠根 layout 继承（会继承成首页 canonical，
  // 而本页在 /sitemap/static.xml 里被提交收录）——见 app/(zh)/layout.tsx 的说明
  alternates: { canonical: absoluteUrl("/notice-source") },
  ...pageSocialMetadata({ path: "/notice-source", title: TITLE, description: DESCRIPTION }),
};

export default function NoticeSourcePage() {
  return (
    <article className="mx-auto max-w-4xl px-4 py-10 text-sm leading-relaxed text-slate-700">
      <header className="mb-8 border-b border-slate-200 pb-6">
        <h1 className="text-2xl font-bold text-slate-900">标讯来源与使用说明</h1>
        <p className="mt-1 text-xs text-slate-500">
          更新日期：2026年11月23日 &nbsp;|&nbsp; 运营主体：杭州云境智展科技有限公司
        </p>
      </header>
      <LegalPageContent filename="notice-source.txt" />
      <footer className="mt-10 border-t border-slate-200 pt-6 text-xs text-slate-400">
        <p>© 2026 杭州云境智展科技有限公司 &nbsp;|&nbsp; osneosmart.com</p>
      </footer>
    </article>
  );
}
