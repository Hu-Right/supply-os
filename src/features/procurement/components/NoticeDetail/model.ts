/**
 * 详情页的契约与纯函数
 *
 * @module features/procurement/components/NoticeDetail/model
 * @description 从 index.tsx 拆出：区块锚点导航、倒计时展示换算、长文折叠阈值、
 *              详情组件 props。纯数据/纯函数，不含 JSX。
 */
import { getCountdown } from "@/shared/utils/countdown";
import { toUnixMs, calendarDaysLeftCst } from "@/shared/utils/unixTs";
import type { NoticeItem, NoticeDetailItem, MembershipStatusView } from "../../types";
/** 区块锚点导航（id, i18n key） */
export const SECTION_NAV: ReadonlyArray<readonly [string, string]> = [
  ["section-summary", "detail_tabSummary"],
  ["section-desc", "procurement_description"],
  ["section-qual", "detail_tabQualification"],
  ["section-buyer", "detail_tabBuyer"],
  ["section-files", "detail_tabMaterials"],
  ["section-ai", "detail_tabAiScore"],
  ["section-similar", "detail_tabSimilar"],
];

/** 倒计时的小时/分/秒用精确差值；「剩余 N 天」统一按日历天数，与列表一致。 */
export function getDisplayCountdown(deadlineTs: number | string | null | undefined) {
  const countdown = getCountdown(deadlineTs);
  if (!countdown) return null;
  const days = calendarDaysLeftCst(toUnixMs(deadlineTs));
  if (days == null || days < 0) return null;
  return { ...countdown, days };
}

/** 长正文折叠阈值（字符数）：超过则默认折叠，展开后可读全文 */
export const DESC_COLLAPSE_THRESHOLD = 800;

export interface NoticeDetailProps {
  notice: NoticeDetailItem;
  actionMessage: string;
  membership: MembershipStatusView | null;
  canUsePaidQuota: boolean;
  isVip: boolean;
  totalRemaining: number;
  isLoggedIn: boolean;
  onBack: () => void;
  onExpressInterest: (notice: NoticeItem, type: "interested" | "subscribed") => void;
  /** 兼容保留：解锁动作已随次数体系下线（2026-11-27），子组件仍声明该回调时以空实现兜底 */
  onAccess?: (notice: NoticeItem) => void;
  /** 打开另一条公告（相似机会点击跳转） */
  onOpenNotice: (notice: NoticeItem) => void;
  /** 当前公告是否已收藏 */
  favorited: boolean;
  /** 收藏/取消收藏（未登录由 hook 内部触发登录） */
  onToggleFavorite: () => void;
  /** 当前公告的详情请求是否已落地（成功/失败都算）：决定"描述是否已是终态" */
  detailSettled?: boolean;
  /** 会员状态是否已就绪（未就绪时无法判断用户能否看全文） */
  membershipReady?: boolean;
}
