/**
 * 公告详情描述区
 * Notice Description Section
 *
 * @module features/procurement/components/NoticeDescriptionSection
 * @description 两段视图切换：平台整理 / 官方原文。
 *              - 默认「平台整理」：中文环境取 description_cn，外语环境取 description_en；
 *              - 「官方原文」：永远取 description（源站原话，不做加工）；
 *              - 整理内容为空时「平台整理」置灰并落到原文，避免空白页；
 *              - 整理为空时补一行「暂无平台整理，已展示官方原文」（2026-12-07 用户口径：
 *                此前只置灰 tab，用户会误以为 VIP 看不到内容）；不出现「翻译中/翻译失败」；
 *              - 整理视图下固定一行免责声明。
 *              交付与商务条款（贸易术语/交付期/合同工期/付款条件）不在这里，
 *              统一由「基本信息」表承载（2026-11-29 用户口径）。
 *              只保留这两个视图，不加来源徽章、置信度等额外元素。
 */
import { useLocale } from "@/core/i18n";

export interface NoticeDescriptionSectionProps {
  /** 平台整理内容是否可用（当前语言下 description_cn / description_en 有值） */
  curatedAvailable: boolean;
  /** 当前视图：true = 官方原文，false = 平台整理（取用户所选，不是强制落原文后的结果） */
  showOriginal: boolean;
  /** 切换视图 */
  toggleOriginal: () => void;
  /** 当前视图要展示的正文 */
  displayDescription: string | undefined;
  /** 描述是否被截断（SQL LEFT 300），用于显示 ... 提示 */
  descriptionTruncated?: boolean;
}

export function NoticeDescriptionSection({
  curatedAvailable,
  showOriginal,
  toggleOriginal,
  displayDescription,
  descriptionTruncated,
}: NoticeDescriptionSectionProps) {
  const { t, locale } = useLocale();
  // 中文环境中文文案，其余语言一律英文（与整理内容取列口径一致）
  const isEn = !locale.toLowerCase().startsWith("zh");
  const L = {
    curated: isEn ? "Curated" : "平台整理",
    official: isEn ? "Original" : "官方原文",
    note: isEn
      ? "Curated content is extracted from the official document automatically and may contain errors. Always refer to the official original for bidding."
      : "平台整理内容由系统从官方文件自动抽取，可能存在偏差，投标请以官方原文为准。",
    noCurated: isEn
      ? "No curated summary is available for this notice. Showing the official original."
      : "本公告暂无平台整理，已展示官方原文。",
  };
  const activeCurated = !showOriginal && curatedAvailable;

  const tabClass = (active: boolean, disabled: boolean) =>
    [
      "px-3 py-1.5 text-xs font-bold border-b-2 -mb-px transition-colors",
      active
        ? "border-teal-600 text-teal-700"
        : "border-transparent text-slate-500 hover:text-slate-700",
      disabled ? "cursor-not-allowed opacity-40 hover:text-slate-500" : "",
    ].join(" ");

  return (
    <div>
      <div role="tablist" aria-label={t("procurement_description")} className="flex items-center gap-1 border-b border-slate-200">
        <button
          type="button"
          role="tab"
          aria-selected={activeCurated}
          disabled={!curatedAvailable}
          onClick={() => { if (curatedAvailable && showOriginal) toggleOriginal(); }}
          className={tabClass(activeCurated, !curatedAvailable)}
        >
          {L.curated}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={showOriginal || !curatedAvailable}
          onClick={() => { if (!showOriginal) toggleOriginal(); }}
          className={tabClass(showOriginal || !curatedAvailable, false)}
        >
          {L.official}
        </button>
      </div>

      {/* 整理缺失时明确说明「已展示官方原文」，避免用户把置灰 tab 误读成「VIP 也看不到」 */}
      {!curatedAvailable && (
        <p className="mt-2 text-xs text-slate-500">{L.noCurated}</p>
      )}

      {/* 不再为「详情加载中」出骨架屏（2026-10-30 用户口径）：列表项已带描述 teaser，
          先展示真实内容，详情返回后原位替换为全文即可。 */}
      <p dir="auto" className="mt-2 whitespace-pre-line break-words text-sm leading-7 text-slate-600">
        {displayDescription || t("procurement_noDesc")}
        {descriptionTruncated && <span className="text-slate-400">...</span>}
      </p>

      {activeCurated && (
        <p className="mt-2 text-3xs text-slate-400">{L.note}</p>
      )}
    </div>
  );
}
