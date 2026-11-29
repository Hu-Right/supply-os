/**
 * 公告详情与支付动作 Hook
 * Notice Detail & Payment Actions Hook
 *
 * @module features/procurement/hooks/useNoticeActions
 * @description 采购详情页动作编排层：组合会员配额、解锁集合与详情加载、
 *              动作处理器与支付回跳对账。路由级
 *              selectedNotice 由 Page 持有并经 setSelectedNotice 注入，
 *              避免与搜索/偏好 hook 循环依赖。
 *              配额不足的付费引导已统一为跳转会员套餐页，
 *              支付成功解锁由 supply-os:notice-paid 事件与回跳对账承担。
 */
import { useCallback, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { emitAppEvent } from "@/core/events";
import type { NoticeItem } from "../types";
import { useNoticeMembership, type UseNoticeMembershipReturn } from "./useNoticeMembership";
import { useNoticeAccess, type UseNoticeAccessReturn } from "./useNoticeAccess";
import { useNoticeHandlers, type UseNoticeHandlersReturn } from "./useNoticeHandlers";
import { useNoticeFavorite, type UseNoticeFavoriteReturn } from "./useNoticeFavorite";
import { usePaymentReturnReconciliation } from "./usePaymentReturnReconciliation";

export interface UseNoticeActionsOptions {
  userId: number | undefined; // 当前登录用户 ID
  isVip: boolean; // 是否 VIP（决定免费配额门槛与解锁类型）
  /** 认证初始化是否完成（未就绪时不得判定为未登录） */
  authReady?: boolean;
  items: NoticeItem[]; // 当前列表数据（openNoticeById 复用列表内已有项）
  setSelectedNotice: Dispatch<SetStateAction<NoticeItem | null>>; // Page 持有的选中详情设置器
  trackClick: (noticeId: number) => void; // T-B9 点击埋点（useNoticeFeedback）
  trackDetailOpen: (noticeId: number) => void; // T-C7 详情打开埋点（useNoticeFeedback）
  /** 支付回跳对账完成后打开公告：列表页传路由跳转，详情页默认写选中态 */
  onOpenNotice?: (noticeId: number) => void | Promise<void>;
  /** 详情加载失败（含原始 ApiError）：独立详情路由用它区分 401/403/404，列表页不传 */
  onDetailError?: (noticeId: number, err: unknown) => void;
}

export interface UseNoticeActionsReturn
  extends UseNoticeMembershipReturn,
    UseNoticeAccessReturn,
    UseNoticeHandlersReturn,
    UseNoticeFavoriteReturn {
  actionMessage: string;
}

export function useNoticeActions(options: UseNoticeActionsOptions): UseNoticeActionsReturn {
  const { userId, isVip, authReady, items, setSelectedNotice, trackClick, trackDetailOpen, onOpenNotice, onDetailError } = options;
  const [actionMessage, setActionMessage] = useState("");

  // P2-2：useCallback 稳定引用，作为 openNotice memo 依赖链的一环
  const onRequireLogin = useCallback(() => emitAppEvent("supply-os:require-login"), []);

  const membership = useNoticeMembership({ userId, isVip });
  const access = useNoticeAccess({ userId, items, setSelectedNotice, onDetailError });
  const favorite = useNoticeFavorite({ userId, onRequireLogin });

  const handlers = useNoticeHandlers({
    userId,
    isVip,
    setSelectedNotice,
    trackClick,
    trackDetailOpen,
    membership,
    access,
    onRequireLogin,
    setActionMessage,
  });

  // 按 id 打开公告详情：打开前清空上一轮动作提示
  const openNoticeById = async (id: number) => {
    setActionMessage("");
    await access.openNoticeById(id);
  };

  // 支付整页跳回后的对账：只认 ?order_no=&trade_no=（公告 id 由详情路由自带）
  usePaymentReturnReconciliation({ refreshMembership: membership.refreshMembership, openNoticeById: onOpenNotice ? async (id: number) => { await onOpenNotice(id); } : openNoticeById, setActionMessage, userId, authReady });

  return {
    ...membership,
    ...access,
    ...handlers,
    ...favorite,
    actionMessage,
    openNoticeById,
  };
}
