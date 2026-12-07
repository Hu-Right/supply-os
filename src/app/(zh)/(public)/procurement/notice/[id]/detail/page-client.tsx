// i18n-allow-file: 中文站点兜底/单位文案，待统一入 i18n
"use client";

/**
 * 用户公告详情页 — 客户端装配
 *
 * @description 复用列表页的详情动作编排（useNoticeActions）与详情组件（NoticeDetail），
 *              只是把承载容器从「列表页内切换」换成独立路由。
 *              未登录时只提示登录，不渲染详情；登录后自动拉取并展示。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth, useUserId } from "@/core/auth";
import { emitAppEvent } from "@/core/events";
import { ApiError } from "@/core/http";
import { NoticeDetail } from "@/features/procurement/components/NoticeDetail";
import { useNoticeActions } from "@/features/procurement/hooks/useNoticeActions";
import type { NoticeItem } from "@/features/procurement/types";

/** 详情页加载骨架：认证初始化与详情取数共用同一态，避免「加载中 → 正在加载公告详情」两次跳变 */
function DetailSkeleton() {
  return (
    <div className="mx-auto max-w-[1200px] space-y-4 pb-24 md:pb-2" aria-busy="true">
      <div className="h-3 w-32 rounded bg-slate-100" />
      <div className="border border-slate-200 bg-white p-4 sm:p-5">
        <div className="h-6 w-3/4 rounded bg-slate-100" />
        <div className="mt-3 h-4 w-1/3 rounded bg-slate-100" />
      </div>
      <div className="space-y-3 border border-slate-200 bg-white p-4 sm:p-5">
        <div className="h-4 w-24 rounded bg-slate-100" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="h-10 rounded bg-slate-50" />
          ))}
        </div>
      </div>
      <div className="space-y-3 border border-slate-200 bg-white p-4 sm:p-5">
        <div className="h-4 w-20 rounded bg-slate-100" />
        <div className="h-3 w-full rounded bg-slate-50" />
        <div className="h-3 w-5/6 rounded bg-slate-50" />
        <div className="h-3 w-2/3 rounded bg-slate-50" />
      </div>
    </div>
  );
}

function LoginPrompt({ onPublic, expired }: { onPublic: () => void; expired?: boolean }) {
  return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <h1 className="text-lg font-extrabold text-slate-900">
        {expired ? "登录状态已失效" : "登录后查看完整公告详情"}
      </h1>
      <p className="mt-2 text-sm text-slate-500">
        {expired
          ? "会话已过期或凭据已失效，请重新登录后查看这条公告。"
          : "完整描述、采购方联系方式、采购文件与 AI 解读需要登录后查看；未登录可先看公开摘要。"}
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <button
          type="button"
          onClick={() => emitAppEvent("supply-os:require-login")}
          className="rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
        >
          {expired ? "重新登录" : "立即登录"}
        </button>
        <button
          type="button"
          onClick={onPublic}
          className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:border-teal-400 hover:text-teal-700"
        >
          查看公开摘要
        </button>
      </div>
    </div>
  );
}

/**
 * 详情不可用的三种真实原因。
 *
 * 2026-11-29 线上事故：此前只有一句「公告不存在或已下线」，401（会话失效）、
 * 403（套餐/行业墙锁定）与真的 404 全都落到同一句文案上，把「登录掉了」
 * 说成「公告没了」。锁定与加载失败都是可恢复的，必须分开说、分开给按钮。
 */
type FailKind = "locked" | "notfound" | "timeout";

const UNAVAILABLE_COPY: Record<FailKind, { title: string; body: string; retryLabel: string | null }> = {
  locked: {
    title: "这条公告需要解锁后查看",
    body: "当前套餐或已开通的行业范围不包含这条公告的正文、联系人与采购文件；你可以先看公开摘要，或升级套餐后查看完整内容。",
    retryLabel: null,
  },
  notfound: {
    title: "公告不存在或已下线",
    body: "这条公告可能已被删除、合并或同步源已下线。你可以返回商机库，或查看公开摘要。",
    retryLabel: "重试",
  },
  timeout: {
    title: "公告加载失败",
    body: "请求超时或服务暂时不可用，这条公告本身未必已下线。请稍后重试，或先查看公开摘要。",
    retryLabel: "重试",
  },
};

function NoticeUnavailable({ kind, onRetry, onPublic, onBack }: {
  kind: FailKind;
  onRetry: () => void;
  onPublic: () => void;
  onBack: () => void;
}) {
  const copy = UNAVAILABLE_COPY[kind];
  return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <h1 className="text-lg font-extrabold text-slate-900">{copy.title}</h1>
      <p className="mt-2 text-sm text-slate-500">{copy.body}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {copy.retryLabel && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-teal-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700"
          >
            {copy.retryLabel}
          </button>
        )}
        <button
          type="button"
          onClick={onPublic}
          className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:border-teal-400 hover:text-teal-700"
        >
          查看公开摘要
        </button>
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:border-teal-400 hover:text-teal-700"
        >
          返回全球商机
        </button>
      </div>
    </div>
  );
}

export default function PageClient() {
  const params = useParams<{ id: string }>();
  const id = Number(params?.id);
  const router = useRouter();
  const { authUser, authReady, isVip } = useAuth();
  const userId = useUserId();
  const [notice, setNotice] = useState<NoticeItem | null>(null);
  /** 详情不可用的真实原因；null = 仍在加载或已成功 */
  const [failKind, setFailKind] = useState<FailKind | null>(null);
  /** 本次不可用是「会话掉了」而不是「本来就没登录」，用于把登录引导说清楚 */
  const [sessionExpired, setSessionExpired] = useState(false);
  // 来源页（列表筛选/首页/SEO 页）由入口带过来；只接受站内路径，防开放重定向
  const [safeFrom] = useState(() => {
    if (typeof window === "undefined") return "/procurement";
    const raw = new URLSearchParams(window.location.search).get("from") ?? "";
    return raw.startsWith("/") && !raw.startsWith("//") ? raw : "/procurement";
  });
  const goBack = () => router.push(safeFrom);
  /** 已按 id 发起过详情加载（actions 的引用每次渲染都变，用 id 判重而不是布尔量） */
  const loadedIdRef = useRef<number | null>(null);
  const promptedRef = useRef(false);

  /**
   * 详情失败按状态码分流（2026-11-29 线上事故修复）。
   *
   * 旧实现把任何失败都塞进「2s 没拿到 title → 公告不存在或已下线」，
   * 于是 401（会话失效）被说成公告下线，用户既看不到真实原因也没有正确的下一步。
   * 401 时 api-client 已清凭据并广播登出 → 这里只标会话态，渲染层转「登录状态已失效」。
   */
  const handleDetailError = useCallback((_noticeId: number, err: unknown) => {
    if (err instanceof ApiError) {
      if (err.status === 401) {
        setSessionExpired(true);
        return;
      }
      if (err.status === 403) {
        setFailKind("locked");
        return;
      }
      if (err.status === 404) {
        setFailKind("notfound");
        return;
      }
    }
    setFailKind("timeout");
  }, []);

  const actions = useNoticeActions({
    userId,
    isVip,
    authReady,
    items: [],
    setSelectedNotice: setNotice,
    trackClick: () => {},
    trackDetailOpen: () => {},
    onDetailError: handleDetailError,
  });

  useEffect(() => {
    // 本地已有用户快照（AuthProvider 从 localStorage 恢复）时先拉详情，不必等
    // /api/auth/user 的刷新往返；authReady 只用于「确实没有登录态」后的登录引导。
    if (!authReady && !authUser) return;
    if (!Number.isFinite(id) || id <= 0) {
      router.replace("/procurement");
      return;
    }
    if (!authUser) {
      // 掉线后用户重新登录要能重拉这条公告
      loadedIdRef.current = null;
      if (!promptedRef.current) {
        promptedRef.current = true;
        emitAppEvent("supply-os:require-login");
      }
      return;
    }
    if (loadedIdRef.current === id) return;
    loadedIdRef.current = id;
    void actions.openNoticeById(id);
    // actions 的 openNoticeById 每次渲染都是新引用，这里只按 id 判重
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, authUser, id, router]);

  const settled = actions.detailSettledPk === id;

  // 切换公告时复位失败态
  useEffect(() => {
    setFailKind(null);
    setSessionExpired(false);
  }, [id]);

  // 兜底：详情已落地但没拿到标题，或长时间没有响应，判为加载失败。
  // 注意这里只兜「没有任何结论」的情况——401/403/404 已由 handleDetailError 分流，
  // 不会再被概括成「公告不存在」。
  useEffect(() => {
    if (!authUser || notice?.title || failKind || sessionExpired) return;
    const timer = setTimeout(() => setFailKind("timeout"), settled ? 2000 : 10000);
    return () => clearTimeout(timer);
  }, [authUser, notice?.title, settled, failKind, sessionExpired]);

  if (failKind) {
    return (
      <NoticeUnavailable
        kind={failKind}
        onRetry={() => window.location.reload()}
        onPublic={() => router.push(`/procurement/notice/${id || ""}`)}
        onBack={goBack}
      />
    );
  }
  if (sessionExpired && !authUser) {
    return (
      <LoginPrompt
        expired
        onPublic={() => router.push(`/procurement/notice/${id || ""}`)}
      />
    );
  }
  if (!authUser) {
    // 认证还在初始化：与详情取数共用同一个骨架，避免出现两个不同的加载文案
    if (!authReady) return <DetailSkeleton />;
    return (
      <LoginPrompt
        onPublic={() => router.push(`/procurement/notice/${id || ""}`)}
      />
    );
  }
  if (!notice?.title) return <DetailSkeleton />;

  return (
    <NoticeDetail
      notice={notice}
      actionMessage={actions.actionMessage}
      membership={actions.membership}
      membershipReady={actions.membershipReady}
      detailSettled={actions.detailSettledPk === notice.noticePk}
      canUsePaidQuota={actions.canUsePaidQuota}
      isVip={isVip}
      totalRemaining={actions.totalRemaining}
      isLoggedIn
      onBack={goBack}
      onExpressInterest={actions.handleExpressInterest}
      onOpenNotice={(n) => router.push(`/procurement/notice/${n.noticePk}/detail?from=${encodeURIComponent(safeFrom)}`)}
      favorited={actions.isFavorite(notice.noticePk)}
      onToggleFavorite={() => void actions.toggleFavorite(notice.noticePk)}
    />
  );
}
