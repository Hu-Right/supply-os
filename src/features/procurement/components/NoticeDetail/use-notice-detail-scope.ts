"use client";

/* eslint-disable @typescript-eslint/no-unused-vars -- 控制器入参整包解构；未用字段是契约的一部分 */

/**
 * 公告详情页的状态与访问判定（控制器 hook）
 *
 * @module features/procurement/components/NoticeDetail/use-notice-detail-scope
 * @description 从 NoticeDetail 拆出：档位门控、锁定态、译本、摘要、倒计时、分享与折叠。
 *              渲染层只读 scope。
 */
/**
 * 招标详情页 — 国内招投标信息站风格（2026-11 重设计）
 *
 * @module features/procurement/components/NoticeDetail
 * @description 只重做详情页 UI，不改动全局框架与权限判定：
 *              - 顶部面包屑 + 标题标签区 + 操作条；
 *              - 基本信息表格（字段存在性驱动：预算/行业/来源平台等缺失时整行不渲染）；
 *              - 锚点式区块导航（采购摘要/采购说明/资格条件/联系人/投标材料/AI 匹配/相似机会）；
 *              - 长正文按长度折叠（>800 字显示前 800 字 + 展开全文）；
 *              - 锁态/会员态沿用现有 coreAccessible + gates 判定，子组件各自处理锁定面板。
 */
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "@/core/i18n";
import { useUserId } from "@/core/auth";
import { useNoticeTranslation } from "../../hooks/useNoticeTranslation";
import { pickDetailTitle } from "./utils";
import { fetchNoticeTranslation } from "../../api";
import { useAiAnalysis } from "../../hooks/useAiAnalysis";
import { noticeTypeKey } from "@/shared/utils/notice-type";
import { getCountryDisplayName } from "@/shared/data/countryNames";
import { formatNoticeTs } from "@/shared/utils/notice-datetime/format";
import { formatNoticeAmount, formatNoticeDeadline, formatNoticeDeadlineLocal } from "../../utils/noticeDisplay";
import { industryDisplayName } from "@/shared/utils/industry-section";
import { buildNoticeTeaser } from "@/shared/utils/text-preview";
import { DESC_COLLAPSE_THRESHOLD, getDisplayCountdown, type NoticeDetailProps } from "./model";
import { useAiMatch } from "../../hooks/useAiMatch";
import { QUALIFICATION_ACCESS_BENEFIT, ORIGINAL_FILE_ACCESS_BENEFIT, SIMILAR_OPPORTUNITY_BENEFIT } from "@/shared/constants/membership";


export function useNoticeDetailScope(props: NoticeDetailProps) {
  const {
    notice, actionMessage, membership, canUsePaidQuota, isVip, totalRemaining,
    isLoggedIn, onBack, onAccess, onOpenNotice, favorited, onToggleFavorite,
    detailSettled = false, membershipReady = true,
  } = props;

  const { t, locale } = useLocale();
  const userId = useUserId();
  const router = useRouter();
  const noticeId = notice.noticePk;
  // 档位门控（服务端按矩阵下发 gates）：notice_translation 控译文、ai_summary 控 AI 摘要。
  // free/included 才算当前用户享有；其余（upgrade/contact/access）一律回落原文。
  const gates = membership?.gates;
  // 锁定态：core_locked === false 为已解锁；notice_view 权益已包含的付费会员
  // 不再依赖单条解锁记录（服务端同样按权益放行），避免出现“权益已包含却仍显示解锁”。
  const accessIncluded = gates?.notice_view === "free" || gates?.notice_view === "included";
  const coreAccessible = notice.coreLocked === false || accessIncluded;
  /**
   * 锁定态版式：标题 + 基本信息 + 采购说明试读（有 notice_description_preview 时）
   * 或公告概况兜底 + 锁定提示；联系人/投标材料/AI 拆解等付费区块不渲染。
   * 例外见各区块：独立权益（资格条件/原始文件/相似机会）已开通的账号仍渲染对应区块。
   */
  const locked = !coreAccessible;
  // 资格条件走独立权益格（qualification_access）：matrix 给 free 打开时，
  // 即使正文仍锁定，也应直接展示资格条件（detail 只回资格字段，coreLocked=true）。
  const qualificationAccessible =
    coreAccessible ||
    notice.qualificationAccess === true ||
    gates?.[QUALIFICATION_ACCESS_BENEFIT] === "free" ||
    gates?.[QUALIFICATION_ACCESS_BENEFIT] === "included";
  const fileAccessible =
    coreAccessible ||
    notice.fileAccess === true ||
    gates?.[ORIGINAL_FILE_ACCESS_BENEFIT] === "free" ||
    gates?.[ORIGINAL_FILE_ACCESS_BENEFIT] === "included";
  const similarAccessible =
    coreAccessible ||
    gates?.[SIMILAR_OPPORTUNITY_BENEFIT] === "free" ||
    gates?.[SIMILAR_OPPORTUNITY_BENEFIT] === "included";
  const canSeeChinese = gates?.notice_translation === "free" || gates?.notice_translation === "included";
  const aiSummaryEnabled = gates?.ai_summary === "free" || gates?.ai_summary === "included";
  const aiMatchEnabled = gates?.ai_match === "free" || gates?.ai_match === "included";
  const accessPending = accessIncluded && !coreAccessible && !actionMessage;
  // ── 描述区付费口径（2026-10-30）──
  // 列表项的 description 是 SQL LEFT(description,300) 截断版，全文只由 /detail 下发。
  //   · 免费/锁定用户：拿不到全文（/detail 必 403），截断版就是终态 ⇒ 立即展示；
  //   · 付费会员/已解锁用户：最终一定拿到全文 ⇒ 全文落地前不渲染描述区，
  //     避免"先截断、后完整"的跳变；会员态还没查回来时按"可能有权限"处理
  //     （宁可晚一点出现，也不闪一次截断版；查询失败会置 ready，自然回退截断版）。
  const mayGetFullText = coreAccessible || (!membershipReady && isLoggedIn);
  const awaitingFullText = mayGetFullText && !detailSettled && !!notice.descriptionTruncated;
  // 匹配层级按会员等级差异化（数据来自 plan_catalog.commercial_tier，不硬编码档位常量）：
  // L1 个人=基础评估 / L3 企业=企业级评估 / L4+ 人工=可定制评估
  const planTier = membership?.plan?.commercialTier ?? "";
  const aiMatchLevelKey =
    planTier === "L4" || planTier === "L5" || planTier === "L6"
      ? "detail_aiMatchLevelCustom"
      : planTier === "L3"
        ? "detail_aiMatchLevelEnterprise"
        : "detail_aiMatchLevelBasic";
  const aiSummary = useAiAnalysis(noticeId, isLoggedIn, coreAccessible, aiSummaryEnabled);
  const aiMatch = useAiMatch(noticeId, aiMatchEnabled);
  // 2026-11-27 会员自动解锁 effect 已随次数体系下线删除：会员打开详情由
  // /detail 的套餐判定直接返回 coreLocked=false，无需任何解锁动作。
  const bidDeadline = !notice.deadlineType || notice.deadlineType === "bid";
  const [countdown, setCountdown] = useState(bidDeadline ? getDisplayCountdown(notice.deadlineTs) : null);
  // 分享面板开关（链接由公告数值 id 拼成规范公开详情页）
  const [shareOpen, setShareOpen] = useState(false);
  // 长正文折叠（>800 字默认收起，展开后可读全文）
  const [descExpanded, setDescExpanded] = useState(false);

  // 外文环境的平台整理兜底：description_en 为空但有中文整理内容时，按需把中文翻成目标语言。
  // 翻译结果写回服务表 description_en（该列即「英文版平台整理」），后续外文用户直接复用；
  // 中文整理被重抽后，由同一路径按需刷新。
  const [curatedTranslated, setCuratedTranslated] = useState<string | null>(null);
  const needsCuratedTranslation = locale !== "zh" && !notice.descriptionEn && !!notice.descriptionCn;
  useEffect(() => {
    setCuratedTranslated(null);
    if (!needsCuratedTranslation || !coreAccessible) return;
    let cancelled = false;
    fetchNoticeTranslation(notice.noticePk, "en", "curated")
      .then((res) => {
        if (!cancelled && res.description) setCuratedTranslated(res.description);
      })
      .catch(() => { /* 翻译失败静默：保持「暂无整理内容」而不阻断原文阅读 */ });
    return () => { cancelled = true; };
  }, [needsCuratedTranslation, notice.noticePk, locale, coreAccessible]);

  // 倒计时每秒刷新；注册制/框架结束日不是投标截止，不显示倒计时
  useEffect(() => {
    if (!bidDeadline) {
      setCountdown(null);
      return;
    }
    const id = setInterval(() => setCountdown(getDisplayCountdown(notice.deadlineTs)), 1000);
    return () => clearInterval(id);
  }, [notice.deadlineTs, bidDeadline]);

  // 切换公告时复位长文展开态
  useEffect(() => {
    setDescExpanded(false);
  }, [notice.noticePk]);

  // 翻译：锁定态不发起请求——/translation 同属付费墙闸口（ARCH-P0 2026-09-05），
  // 锁定态发起必 403 core_locked；锁定面板标题来自列表 i18n 字段，无需译文。
  // 解锁后 core_locked 翻转为 false，钩子自动补发。
  const { displayTitle: hookDisplayTitle, showOriginal, toggleOriginal } = useNoticeTranslation(
    coreAccessible && canSeeChinese ? notice.noticePk : undefined, locale,
    `${notice.title || ""}\n${notice.description || ""}`,
    canSeeChinese && locale === "zh" ? (notice.titleI18n || undefined) : undefined,
  );
  // 中文优先读服务表 title_cn；缺失时才走详情按需翻译，避免详情标题永远停在原文。
  const translatedTitle = locale === "zh"
    ? (notice.titleCn || (canSeeChinese ? hookDisplayTitle : undefined) || notice.title)
    : notice.title;
  // 「官方原文」视图下 H1 也回到原文标题：用户切原文就是为了核对，标题仍是译文会
  // 出现「标题一套、正文一套」的割裂（分享面板的 title 同样跟随 displayTitle）。
  const displayTitle = pickDetailTitle({
    showOriginal,
    original: notice.title,
    translated: translatedTitle,
  });
  // 平台整理 / 官方原文两视图：中文环境取 description_cn，其余语言一律取 description_en。
  // 2026-12-21 起免费登录用户可读采购说明试读片段（服务端 50% / 最多 500 字），
  // 完整内容仍由 notice_view / notice_translation 控制。
  const descriptionPreview = notice.descriptionPreview ?? null;
  const originalFull = notice.originalDescription || notice.description || "";
  const originalPreview = descriptionPreview?.original ?? null;
  const originalText = originalFull || originalPreview?.text || "";
  const originalIsPreview = !originalFull && !!originalPreview?.text;

  const curatedFull = locale === "zh"
    ? (notice.descriptionCn || "")
    : (notice.descriptionEn || curatedTranslated || "");
  const curatedPreview = locale === "zh" ? (descriptionPreview?.curated ?? null) : null;
  const curatedText = curatedFull || curatedPreview?.text || "";
  const curatedIsPreview = !curatedFull && !!curatedPreview?.text;

  // 整理内容为空时强制落原文，避免空白页。
  const curatedAvailable = !!curatedText && (locale !== "zh" || canSeeChinese || curatedIsPreview);
  const effectiveShowOriginal = !curatedAvailable || showOriginal;
  const displayDescription = effectiveShowOriginal ? originalText : curatedText;
  const displayIsPreview = effectiveShowOriginal ? originalIsPreview : curatedIsPreview;
  const hasDescriptionPreview = originalIsPreview || curatedIsPreview;
  // 长正文折叠：只在有正文且超阈值时出现「展开全文」
  const descRaw = displayDescription || "";
  const descIsLong = descRaw.length > DESC_COLLAPSE_THRESHOLD;
  const descShown = descIsLong && !descExpanded ? descRaw.slice(0, DESC_COLLAPSE_THRESHOLD) : descRaw;

  // 锁定态概况：有采购说明试读时由「采购说明」区承担，不再重复公告概况；
  // 无试读片段时保持原兜底（上游 SQL 已按 300 字截断）。
  const overview = locked && !hasDescriptionPreview
    ? buildNoticeTeaser(descRaw, {
        limit: 300,
        // 列表载荷的 description 就是 SQL LEFT(300) 的结果，长度顶到 300 即视为已截断
        // （descriptionTruncated 只在详情接口回包里有，锁定态拿不到）。
        truncated: !!notice.descriptionTruncated || descRaw.length >= 300,
      })
    : "";
  // 摘要无中文时给一行中文事实引导（原文可能是葡/挪/西语），不臆造译文。
  const overviewNeedsIntro = !!overview && !/[\u4e00-\u9fff]/.test(overview);

  const typeKey = noticeTypeKey(notice.noticeTypeCode);
  const visibleAgency = locale === "zh"
    ? (notice.buyerNameCn || notice.buyerName || t("procurement_buyerUnavailable"))
    : (notice.buyerName || t("procurement_buyerUnavailable"));

  // 信息表数据（发布时间：源有真实时刻则到分，否则只到日，与 SEO 页同口径）
  const publishDate = notice.publishedTs ? formatNoticeTs(notice.publishedTs) : "-";
  const deadlineText = formatNoticeDeadline(
    notice.deadlineTs, notice.deadlineType, notice.deadlineTimezone, locale, t, notice.timezoneSource,
  ) || t("procurement_noDeadline");
  // 2026-11-11 口径统一：主时间一律北京时间；发标地当地时间作为补充标注（列表页不显示，避免拥挤）
  const deadlineLocal = formatNoticeDeadlineLocal(notice.deadlineTs, notice.deadlineTimezone, notice.timezoneSource);
  const deadlineDisplay = deadlineLocal ? `${deadlineText}（${deadlineLocal}）` : deadlineText;
  const budgetText = formatNoticeAmount(notice.estimatedValue, notice.currencyCode, locale);
  const typeLabel = typeKey ? t(typeKey) : notice.noticeTypeCode || "-";
  // 行业（采购主题 canonical slug）→ 采购类别标签；物表外/空值返回 null，不展示原始码
  const industryLabel = industryDisplayName(notice.industry, locale);
  // 字段存在性（数据自适应）：缺失字段整行/整块不渲染，不留空值占位
  const hasBudget = !!budgetText;
  const countryLabel = getCountryDisplayName(notice.countryCode || "", locale);
  const platformText = notice.platform
    ? (locale !== "zh" ? notice.platform.canonical : (notice.platform.zh || notice.platform.canonical))
    : "";
  // 详情页「参考编号」统一展示站内公告主键 notice.id（与列表卡片、按编号搜索同一口径）。
  const refText = String(noticeId);

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const upgradeMembership = () => router.push(`/membership?notice_id=${notice.noticePk}`);
  return {
    countdown,
    setCountdown,
    shareOpen,
    setShareOpen,
    descExpanded,
    setDescExpanded,
    curatedTranslated,
    setCuratedTranslated,
    t,
    locale,
    showOriginal,
    toggleOriginal,
    userId,
    router,
    noticeId,
    gates,
    accessIncluded,
    coreAccessible,
    locked,
    qualificationAccessible,
    fileAccessible,
    similarAccessible,
    canSeeChinese,
    aiSummaryEnabled,
    aiMatchEnabled,
    accessPending,
    mayGetFullText,
    awaitingFullText,
    planTier,
    aiMatchLevelKey,
    aiSummary,
    aiMatch,
    bidDeadline,
    needsCuratedTranslation,
    displayTitle,
    curatedText,
    curatedAvailable,
    effectiveShowOriginal,
    displayDescription,
    displayIsPreview,
    hasDescriptionPreview,
    descRaw,
    descIsLong,
    descShown,
    overview,
    overviewNeedsIntro,
    typeKey,
    visibleAgency,
    publishDate,
    deadlineText,
    deadlineLocal,
    deadlineDisplay,
    budgetText,
    typeLabel,
    industryLabel,
    hasBudget,
    countryLabel,
    platformText,
    refText,
    scrollToSection,
    upgradeMembership,
  };
}

export type NoticeDetailScope = ReturnType<typeof useNoticeDetailScope>;
