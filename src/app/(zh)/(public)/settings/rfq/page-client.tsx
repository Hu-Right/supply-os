"use client";

/**
 * /settings/rfq — 采购方工作台（新发布域）
 * @module app/(public)/settings/rfq/page-client
 * @description 我的项目列表：编号/版本/状态/授权态/核验态 + 操作（编辑/授权书/匹配名单/撤回/
 *              删除草稿/从列表移除已关闭）+ 服务端分页。七步流程的位置感：每行展示项目卡在哪一步。
 *              删除分级：draft → 物理删除；closed → 仅从列表移除（软隐藏）；其余只能撤回。
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale } from "@/core/i18n";
import { api } from "@/core/http";
import { copyProject, fetchMyProjects, removeProject, withdrawProject, type ProjectSummary } from "@/features/procurement-demand/api";
import {
  PROJECT_STATUS_BADGE_CLASS,
  resolveProjectDisplayStatus,
} from "@/features/procurement-demand/project-status";
import { ConfirmDialog, Pagination } from "@/shared/ui";

/** 工作台每页条数：卡片信息密度高，10 条一页比默认 20 条更好扫读 */
const PAGE_SIZE = 10;

interface AuthStatus {
  letterHash: string;
  versionNo: number;
  status: "none" | "pending" | "verified" | "rejected";
}

function PageClientInner() {
  const { t } = useLocale();
  const router = useRouter();
  const [items, setItems] = useState<ProjectSummary[]>([]);
  const [authMap, setAuthMap] = useState<Record<number, AuthStatus | null>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** 服务端分页：page 为 1-based；total 来自列表接口，totalPages 由此派生 */
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  /** 撤回二次确认目标（统一 ConfirmDialog，不再 window.confirm） */
  const [withdrawTarget, setWithdrawTarget] = useState<number | null>(null);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  /** 删除/移除二次确认目标：deleted=草稿物理删除，hidden=已关闭仅从列表移除 */
  const [removeTarget, setRemoveTarget] = useState<{ id: number; outcome: "deleted" | "hidden" } | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchMyProjects({ page, pageSize: PAGE_SIZE });
      setTotal(r.total);
      // 列表在别处变少（另一标签页删除/到期清理）时当前页可能越界：收回到最后一页
      const pages = Math.max(1, Math.ceil(r.total / PAGE_SIZE));
      if (page > pages) {
        setPage(pages);
        return;
      }
      setItems(r.items);
      setError("");
      // 并行拉本页每行的授权状态（每页最多 PAGE_SIZE 行，量级可控）
      const entries = await Promise.all(
        r.items.map(async (p) => {
          try {
            const a = await api<AuthStatus>(`/api/procurement/projects/${p.id}/authorization`);
            return [p.id, a] as const;
          } catch {
            return [p.id, null] as const;
          }
        }),
      );
      setAuthMap(Object.fromEntries(entries));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => { load(); }, [load]);

  /**
   * 撤回/删除后刷新列表：若删掉的正好是当前页最后一行且不在首页，回退一页，
   * 避免停在一个已不存在的空白页上。
   */
  const reloadAfterRowRemoved = async () => {
    if (items.length === 1 && page > 1) setPage(page - 1);
    else await load();
  };

  const doWithdraw = async () => {
    if (withdrawTarget == null) return;
    const reason = window.prompt(t("pc_wb_withdraw_reason_prompt"), "");
    if (reason === null) return;
    if (reason.trim().length < 4) {
      setNotice(t("pc_wb_withdraw_reason_required"));
      return;
    }
    setWithdrawBusy(true);
    setNotice("");
    try {
      await withdrawProject(withdrawTarget, reason.trim());
      setWithdrawTarget(null);
      await reloadAfterRowRemoved();
    } catch (err) {
      setNotice((err as Error).message || t("pc_err_generic"));
    } finally {
      setWithdrawBusy(false);
    }
  };

  const onCopy = async (id: number) => {
    try {
      const r = await copyProject(id);
      router.push(`/rfq/${r.id}/publish`);
    } catch (err) {
      setNotice((err as Error).message || t("pc_err_generic"));
    }
  };

  const doRemove = async () => {
    if (!removeTarget) return;
    setRemoveBusy(true);
    setNotice("");
    try {
      await removeProject(removeTarget.id);
      setRemoveTarget(null);
      await reloadAfterRowRemoved();
    } catch (err) {
      setNotice((err as Error).message || t("pc_err_generic"));
    } finally {
      setRemoveBusy(false);
    }
  };

  const authBadge = (p: ProjectSummary) => {
    if (p.status === "draft") return <span className="rounded-full bg-secondary-100 px-2 py-0.5 text-xs text-secondary-500">{t("pc_wb_auth_na")}</span>;
    const a = authMap[p.id];
    const label =
      a?.status === "verified" ? t("pc_wb_auth_verified")
      : a?.status === "pending" ? t("pc_wb_auth_pending")
      : a?.status === "rejected" ? t("pc_wb_auth_rejected")
      : t("pc_wb_auth_unsigned");
    const cls =
      a?.status === "verified" ? "bg-teal-100 text-teal-800"
      : a?.status === "pending" ? "bg-amber-100 text-amber-800"
      : a?.status === "rejected" ? "bg-red-100 text-red-700"
      : "bg-secondary-100 text-secondary-500";
    return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>;
  };

  /** 需求/资金核验态（F05 三态口径：主体已核验 / 需求待核验 / 资金未核验） */
  const verifyBadges = (p: ProjectSummary) => {
    if (p.status === "draft") return null;
    const rv = p.requirementVerify || "pending";
    const fv = p.fundVerify || "unverified";
    const rvCls =
      rv === "pass" ? "bg-teal-100 text-teal-800"
      : rv === "risk" || rv === "reject" ? "bg-red-100 text-red-700"
      : "bg-amber-100 text-amber-800";
    const fvCls = fv === "verified" ? "bg-teal-100 text-teal-800" : "bg-secondary-100 text-secondary-500";
    return (
      <>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${rvCls}`}>{t("pc_wb_rv")}：{t(`pc_verify_${rv}`)}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${fvCls}`}>{t("pc_wb_fv")}：{t(fv === "verified" ? "pc_fv_verified" : "pc_fv_unverified")}</span>
      </>
    );
  };

  return (
    <div className="rounded-2xl border border-secondary-200 bg-white p-6 shadow-xs">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-extrabold text-secondary-900">{t("pc_wb_title")}</h1>
        <Link className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white" href="/rfq">
          {t("pc_wb_new")}
        </Link>
      </div>
      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      {notice && <div className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{notice}</div>}
      {loading ? (
        <div className="py-10 text-center text-sm text-secondary-400">…</div>
      ) : items.length === 0 ? (
        <div className="py-10 text-center text-sm text-secondary-400">{t("pc_wb_empty")}</div>
      ) : (
        <div className="grid gap-3">
          {items.map((p) => {
            const displayStatus = resolveProjectDisplayStatus(p);
            const detailHref = p.status === "published" && p.noticeId
              ? `/procurement/notice/${p.noticeId}/detail`
              : `/rfq/${p.id}/publish`;
            return (
            <div key={p.id} className="rounded-xl border border-secondary-200 p-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <Link
                    href={detailHref}
                    className="text-sm font-bold text-secondary-900 hover:text-teal-700"
                  >
                    {p.titleZh}
                  </Link>
                  <div className="mt-1 text-xs text-secondary-400">{p.reference} · v{p.versionNo}</div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${PROJECT_STATUS_BADGE_CLASS[displayStatus]}`}>{t(`pc_wb_status_${displayStatus}`)}</span>
                  {p.duplicateOfProjectId ? (
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">
                      {t("pc_duplicate_badge")}
                    </span>
                  ) : null}
                  {authBadge(p)}
                  {verifyBadges(p)}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                {(p.status === "draft" || p.status === "need_info") && (
                  <Link className="rounded-lg border border-secondary-300 px-3 py-1.5 font-semibold text-secondary-600" href={`/rfq/${p.id}/publish`}>
                    {t("pc_wb_edit")}
                  </Link>
                )}
                {(p.status === "submitted" || p.status === "under_review" || p.status === "published") && (
                  <Link className="rounded-lg border border-teal-500 px-3 py-1.5 font-semibold text-teal-700" href={`/rfq/${p.id}/publish`}>
                    {t("pc_wb_letter")}
                  </Link>
                )}
                {p.status === "approved" && (
                  <Link className="rounded-lg border border-violet-300 px-3 py-1.5 font-semibold text-violet-700" href={`/rfq/${p.id}/publish`}>
                    {t("pc_confirm_publish")}
                  </Link>
                )}
                {p.status !== "closed" && p.status !== "draft" && (
                  <button type="button" onClick={() => setWithdrawTarget(p.id)} className="rounded-lg border border-red-200 px-3 py-1.5 font-semibold text-red-600">
                    {t("pc_wb_withdraw")}
                  </button>
                )}
                {p.status === "draft" && (
                  <button
                    type="button"
                    onClick={() => setRemoveTarget({ id: p.id, outcome: "hidden" })}
                    className="rounded-lg border border-secondary-300 px-3 py-1.5 font-semibold text-secondary-600"
                  >
                    {t("pc_wb_remove")}
                  </button>
                )}
                {p.status === "closed" && (
                  <button
                    type="button"
                    onClick={() => setRemoveTarget({ id: p.id, outcome: "hidden" })}
                    className="rounded-lg border border-secondary-300 px-3 py-1.5 font-semibold text-secondary-600"
                  >
                    {t("pc_wb_remove")}
                  </button>
                )}
                <button type="button" onClick={() => void onCopy(p.id)} className="rounded-lg border border-secondary-300 px-3 py-1.5 font-semibold text-secondary-600">
                  {t("pc_copy")}
                </button>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {/* 服务端分页：只有一页时不渲染翻页条，避免"1/1"噪声 */}
      {items.length > 0 && totalPages > 1 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          serverPageSize={PAGE_SIZE}
          total={total}
          loading={loading}
          onPageChange={setPage}
        />
      )}

      <ConfirmDialog
        open={withdrawTarget != null}
        onClose={() => setWithdrawTarget(null)}
        onConfirm={() => void doWithdraw()}
        title={t("pc_wb_withdraw")}
        description={t("pc_wb_withdraw_confirm")}
        confirmLabel={t("pc_wb_withdraw")}
        variant="danger"
        loading={withdrawBusy}
      />

      <ConfirmDialog
        open={removeTarget != null}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => void doRemove()}
        title={t(removeTarget?.outcome === "hidden" ? "pc_wb_remove" : "pc_wb_delete")}
        description={t(removeTarget?.outcome === "hidden" ? "pc_wb_remove_confirm" : "pc_wb_delete_confirm")}
        confirmLabel={t(removeTarget?.outcome === "hidden" ? "pc_wb_remove" : "pc_wb_delete")}
        variant="danger"
        loading={removeBusy}
      />
    </div>
  );
}

export default function PageClient() {
  return <PageClientInner />;
}
