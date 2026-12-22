// i18n-allow-file: 单篇资料包运营工单页（内部客服/运营使用，中文运营口径）
"use client";

/**
 * 单篇公告资料包 · 运营工单页（/ops/notice-packs）
 *
 * @description 运营邮箱允许列表（NOTICE_PACK_OPS_EMAILS）内的登录账号可用：
 *              查看已支付待分配订单 → 分配/认领客服 → 为 4 个文档上传交付物。
 *              每次操作后刷新列表；列表由服务端按待处理优先排序。
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/core/auth";
import { emitAppEvent } from "@/core/events";
import { NOTICE_PACK_DOCS, NOTICE_PACK_PRICE, type NoticePackDocType } from "@/shared/constants/notice-pack";
import {
  assignOpsNoticePackOrder,
  fetchOpsNoticePackOrders,
  uploadOpsNoticePackDeliverable,
  type NoticePackOpsOrder,
} from "./api";

const MAX_FILE_BYTES = 30 * 1024 * 1024;

const STATUS_LABEL: Record<string, string> = {
  awaiting_assignment: "待分配客服",
  assigned: "已分配 · 待联系/制作",
  in_progress: "制作中",
  delivered: "已交付",
  refunded: "已退款",
  cancelled: "已取消",
};
const STATUS_CLASS: Record<string, string> = {
  awaiting_assignment: "bg-amber-100 text-amber-800",
  assigned: "bg-sky-100 text-sky-800",
  in_progress: "bg-indigo-100 text-indigo-800",
  delivered: "bg-teal-100 text-teal-800",
  refunded: "bg-slate-200 text-slate-600",
  cancelled: "bg-slate-200 text-slate-600",
};

function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("zh-CN", { hour12: false });
}

function sizeText(bytes: number | null | undefined): string {
  if (bytes == null) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function OpsOrderCard({
  order,
  staffLabel,
  onUpdated,
}: {
  order: NoticePackOpsOrder;
  staffLabel: string;
  onUpdated: (next: NoticePackOpsOrder) => void;
}) {
  const [assignee, setAssignee] = useState(order.assignedTo || staffLabel);
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const workable = ["awaiting_assignment", "assigned", "in_progress"].includes(order.status);
  const assigned = order.status !== "awaiting_assignment" && Boolean(order.assignedTo);
  const deliveredCount = order.deliverables.filter((d) => d.status === "delivered").length;
  const paidAtMs = order.paidAt ? new Date(order.paidAt).getTime() : Number.NaN;
  const contactDeadline = Number.isFinite(paidAtMs) ? paidAtMs + 60 * 60 * 1000 : null;
  const contactOverdue = Boolean(workable && contactDeadline !== null && Date.now() > contactDeadline);

  useEffect(() => {
    setAssignee(order.assignedTo || staffLabel);
  }, [order.orderNo, order.assignedTo, staffLabel]);

  const doAssign = async () => {
    setError(""); setMsg("");
    if (!assignee.trim()) { setError("请填写客服姓名或账号"); return; }
    setBusy("assign");
    try {
      const res = await assignOpsNoticePackOrder(order.orderNo, assignee.trim());
      onUpdated(res.order);
      setMsg("客服已分配/改派");
    } catch (e) {
      setError((e as Error)?.message || "分配失败");
    } finally {
      setBusy("");
    }
  };

  const doUpload = async (docType: NoticePackDocType, file: File | null) => {
    setError(""); setMsg("");
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { setError("单个文档不得超过 30MB"); return; }
    setBusy(`upload:${docType}`);
    try {
      const res = await uploadOpsNoticePackDeliverable(order.orderNo, docType, file);
      onUpdated(res.order);
      setMsg("交付文档已上传");
    } catch (e) {
      setError((e as Error)?.message || "上传失败");
    } finally {
      setBusy("");
    }
  };

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_CLASS[order.status] || "bg-slate-100 text-slate-600"}`}>
              {STATUS_LABEL[order.status] || order.status}
            </span>
            <span className="text-2xs text-slate-400">订单 {order.orderNo}</span>
            <span className="text-2xs text-slate-400">¥{Number(order.amount || NOTICE_PACK_PRICE).toFixed(2)}</span>
          </div>
          <h2 className="mt-2 text-base font-extrabold text-slate-900">{order.noticeTitle}</h2>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            <span>公告 #{order.noticeId}</span>
            <span>买家：{order.buyerName || "—"}</span>
            <span>国家/地区：{order.countryCode || "—"}</span>
            {order.sourceUrl ? <Link href={order.sourceUrl} target="_blank" className="text-teal-700 underline underline-offset-2">原公告链接</Link> : null}
          </div>
        </div>
        <div className="text-right text-xs leading-6 text-slate-500">
          <div>支付：{formatTime(order.paidAt)}</div>
          {contactDeadline && workable ? (
            <div className={contactOverdue ? "font-bold text-rose-600" : "font-semibold text-amber-700"}>
              {contactOverdue
                ? "已超时：请立即联系买家"
                : `联系时限：${formatTime(new Date(contactDeadline).toISOString())} 前（1 小时内）`}
            </div>
          ) : null}
          <div>下单：{formatTime(order.createdAt)}</div>
          <div>已交付：{deliveredCount}/4</div>
        </div>
      </div>

      <div className="mt-3 grid gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 sm:grid-cols-2">
        <div><span className="text-slate-400">手机号：</span>{order.contactPhone || "—"}</div>
        <div className="break-all"><span className="text-slate-400">邮箱：</span>{order.contactEmail || "—"}</div>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-xs">
          <span className="mb-1 block font-semibold text-slate-600">专属客服</span>
          <input
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            disabled={!workable}
            className="w-56 rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal-500 disabled:bg-slate-100"
            placeholder="客服姓名或运营账号"
            data-testid={`ops-assignee-${order.orderNo}`}
          />
        </label>
        {workable ? (
          <button
            type="button"
            onClick={() => void doAssign()}
            disabled={busy === "assign"}
            data-testid={`ops-assign-${order.orderNo}`}
            className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {busy === "assign" ? "分配中…" : assigned ? "改派客服" : "分配客服"}
          </button>
        ) : null}
        {order.assignedBy ? <span className="text-2xs text-slate-400">由 {order.assignedBy} 分配</span> : null}
      </div>

      <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
        {NOTICE_PACK_DOCS.map((doc) => {
          const d = order.deliverables.find((x) => x.docType === doc.code);
          const delivered = d?.status === "delivered";
          return (
            <div key={doc.code} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs" data-testid={`ops-doc-${order.orderNo}-${doc.code}`}>
              <span className="w-32 shrink-0 font-semibold text-slate-700">{doc.i18nKey === "noticePackDocProcurement" ? "采购详情" : doc.i18nKey === "noticePackDocWebsite" ? "投标网站指南" : doc.i18nKey === "noticePackDocCompetitor" ? "竞争对手调研" : "买家分析"}</span>
              <span className="min-w-0 flex-1 truncate text-slate-500">
                {delivered ? `${d?.originalName || "已交付文档"}${d?.sizeBytes ? `（${sizeText(d.sizeBytes)}）` : ""}` : "待上传"}
              </span>
              {workable && assigned ? (
                <label className="relative inline-flex cursor-pointer items-center rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-teal-500 hover:text-teal-700">
                  <span>{busy === `upload:${doc.code}` ? "上传中…" : delivered ? "替换文档" : "上传文档"}</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"
                    className="absolute inset-0 cursor-pointer opacity-0"
                    disabled={Boolean(busy)}
                    data-testid={`ops-file-${order.orderNo}-${doc.code}`}
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      e.currentTarget.value = "";
                      void doUpload(doc.code, file);
                    }}
                  />
                </label>
              ) : (
                <span className="text-2xs text-slate-400">{workable && !assigned ? "先分配客服" : delivered ? "已交付" : ""}</span>
              )}
            </div>
          );
        })}
      </div>

      {error ? <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p> : null}
      {msg ? <p className="mt-2 text-xs font-semibold text-teal-700">{msg}</p> : null}
      {order.status === "delivered" ? (
        <p className="mt-2 text-xs text-slate-500">4 份文档已交付，买家可在详情页或「我的资料包」下载。</p>
      ) : null}
    </article>
  );
}

export function OpsNoticePacksPage() {
  const { authUser, authReady } = useAuth();
  const [orders, setOrders] = useState<NoticePackOpsOrder[] | null>(null);
  const [staff, setStaff] = useState<{ email: string; label: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const res = await fetchOpsNoticePackOrders();
      setOrders(res.orders);
      setStaff(res.staff);
    } catch (e) {
      setError((e as Error)?.message || "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !authUser) return;
    void load();
  }, [authReady, authUser, load]);

  const updateOrder = (next: NoticePackOpsOrder) => {
    setOrders((prev) => (prev ? prev.map((o) => (o.orderNo === next.orderNo ? next : o)) : prev));
  };

  return (
    <div className="mx-auto max-w-[1100px] space-y-4 pb-24 md:pb-6">
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-4 sm:px-5">
        <h1 className="text-xl font-extrabold text-slate-900">单篇资料包 · 客服工单</h1>
        <p className="mt-1 text-xs leading-5 text-slate-500">
          ¥500/条公告 · 4 份人工定制资料（采购详情、投标网站指南、竞争对手调研、买家分析）。
          支付成功后 1 小时内必须联系买家并分配客服，再上传 4 个交付文档；全部上传后订单自动标记「已交付」。
        </p>
        {staff ? <p className="mt-1 text-2xs text-slate-400">当前运营：{staff.label}（{staff.email}）</p> : null}
      </div>

      {!authReady ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">加载中…</p>
      ) : !authUser ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center">
          <p className="text-sm text-slate-600">请先使用已授权的运营账号登录。</p>
          <button type="button" onClick={() => emitAppEvent("supply-os:require-login")} className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white">登录运营账号</button>
        </div>
      ) : error && orders === null ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center">
          <p className="text-sm text-rose-600">{error}</p>
          <button type="button" onClick={() => void load()} className="mt-3 rounded-lg border border-teal-600 px-4 py-2 text-xs font-bold text-teal-700">重试</button>
        </div>
      ) : orders === null ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">加载工单中…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>待分配 {orders.filter((o) => o.status === "awaiting_assignment").length} · 制作中 {orders.filter((o) => o.status === "assigned" || o.status === "in_progress").length} · 已交付 {orders.filter((o) => o.status === "delivered").length}</span>
            <button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-slate-300 px-3 py-1.5 font-bold text-slate-600 hover:border-teal-500 disabled:opacity-50">
              {loading ? "刷新中…" : "刷新工单"}
            </button>
          </div>
          {error ? <p className="text-xs font-semibold text-rose-600">{error}</p> : null}
          {orders.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500">暂无已支付资料包订单。</div>
          ) : (
            <div className="space-y-3">
              {orders.map((order) => (
                <OpsOrderCard key={order.orderNo} order={order} staffLabel={staff?.label || authUser.email} onUpdated={updateOrder} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

OpsNoticePacksPage.displayName = "OpsNoticePacksPage";
