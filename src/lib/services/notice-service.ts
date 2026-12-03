/**
 * 公告交互服务层
 * Notice Interaction Service
 *
 * @module lib/services/notice-service
 * @description 封装公告浏览/意向/收藏等高频操作，供 API 路由薄壳调用。
 *              消除路由层直接 import NoticeInteractionRepo 的架构违规。
 *              2026-11-27 解锁列表/解锁动作包装随次数体系下线删除。
 */
import { getPool } from "@/lib/db/pool";
import { NoticeInteractionRepo } from "@/lib/repos/notices/notice-interaction.repo";
import { NoticeDetailRepo } from "@/lib/repos/notices/notice-detail.repo";
import { NoticeFeedbackRepo } from "@/lib/repos/notices/notice-feedback.repo";
import { NoticeFavoriteRepo } from "@/lib/repos/notices/notice-favorite.repo";
import { getNoticeCardsByIds } from "./notice-v2/unified-search";
import type { NoticeCardDto } from "@/types/notice-api";
import {
  submitInterest,
  processFeedback,
  NoticeNotFoundError,
  type FeedbackResult,
} from "./notice-actions";
import { loadNoticeNodeCodes, persistInterestNodeCodes } from "./commodity/interest";
import type { RecoFeedbackItem } from "@/lib/repos/notices/notice-feedback.repo";
export type { RecoFeedbackItem } from "@/lib/repos/notices/notice-feedback.repo";

// ── 浏览计数 ──

/** 记录公告浏览流水 */
export async function recordNoticeView(params: { userId: number; noticeId: number; ip: string }): Promise<void> {
  const repo = new NoticeInteractionRepo(getPool());
  return repo.insertView(params);
}

// ── 意向提交（包装 submitInterest，消除路由侧 DI 构造） ──

/** 提交公告意向 */
export async function submitNoticeInterest(params: {
  userId: number; noticeId: number; interestType: "interested" | "subscribed"; note: string;
}): Promise<void> {
  const pool = getPool();
  return submitInterest(
    {
      detailRepo: new NoticeDetailRepo(pool),
      interactionRepo: new NoticeInteractionRepo(pool),
      dbPool: pool,
    },
    params,
  );
}

// ── 收藏（用户私有书签，与意向/订阅的销售线索语义分离） ──

/** 收藏/取消收藏（toggle，返回切换后的状态） */
export async function toggleNoticeFavorite(params: {
  userId: number; noticeId: number;
}): Promise<{ favorited: boolean }> {
  const pool = getPool();
  const repo = new NoticeFavoriteRepo(pool);
  if (!(await repo.noticeExists(params.noticeId))) {
    throw new NoticeNotFoundError();
  }
  if (await repo.exists(params.userId, params.noticeId)) {
    await repo.remove(params.userId, params.noticeId);
    return { favorited: false };
  }
  await repo.insert(params.userId, params.noticeId);
  // 收藏写入兴趣节点画像（feedback_favorite +0.8，白名单既有来源）：
  // 仅喂推荐画像，不写 notice_interests（销售线索漏斗保持纯净）；
  // 取消收藏不衰减，与其他来源口径一致；反复 toggle 由单码 500 软上限兜底。
  // 小表剥离后兴趣画像吃 UGT 归属节点（倒排行），不再读主表 旧品类快照列
  try {
    const nodes = (await loadNoticeNodeCodes(pool, [params.noticeId]).catch(() => new Map())).get(params.noticeId) ?? [];
    await persistInterestNodeCodes(pool, params.userId, nodes, "feedback_favorite", 0.8);
  } catch (e) {
    console.warn("[notice-service] favorite interest-code persist failed (non-critical):", e);
  }
  return { favorited: true };
}

/** 用户已收藏的公告 id 集合（列表卡片/详情按钮状态回显） */
export async function listNoticeFavoriteIds(userId: number): Promise<number[]> {
  return new NoticeFavoriteRepo(getPool()).listNoticeIds(userId);
}

/** 我的收藏分页列表：repo 只出有序 notice.id，卡片字段统一走 notice 主表 DTO。 */
export async function listNoticeFavorites(params: {
  userId: number; limit: number; offset: number; lang?: string | null;
}): Promise<{ total: number; items: NoticeCardDto[] }> {
  const pool = getPool();
  void params.lang;
  const { total, ids } = await new NoticeFavoriteRepo(pool).listFavorites(
    params.userId, params.limit, params.offset,
  );
  const items = await getNoticeCardsByIds(pool, ids);
  return { total, items };
}

// ── 翻译获取已切 notice-v2/translation（旧 translation-flow 已退役） ──

export { NoticeNotFoundError };

// ── 推荐反馈（包装 processFeedback） ──

/** 处理推荐反馈（返回计数结果，字段全 camel：received/inserted/deduped） */
export async function submitNoticeFeedback(params: {
  userId: number; sessionId: string; items: RecoFeedbackItem[];
}): Promise<FeedbackResult> {
  const pool = getPool();
  return processFeedback(
    {
      feedbackRepo: new NoticeFeedbackRepo(pool),
      dbPool: pool,
    },
    params,
  );
}
