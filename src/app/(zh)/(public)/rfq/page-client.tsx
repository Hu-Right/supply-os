"use client";

/**
 * /rfq — 全球采购需求发布（新发布域，整体替换旧 RFQ 向导）
 * @module app/(public)/rfq/page-client
 * @description 页面组成：主体认证卡（七步流程第 1 步状态）+ 发布向导（第 2/3 步）+
 *              需求广场（第 7 步对外面）。供应商响应/报价面随旧域退役（P4 按全案重建）。
 *
 *              国家行业代理模式（?agentBoard=...）：仍然渲染同一个 ProcurementWizard，
 *              只是不显示主站采购主体认证卡，交付国家由代理板块预填并锁定。
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale } from "@/core/i18n";
import { fetchMyBuyer, type BuyerInfo } from "@/features/procurement-demand/api";
import { ProcurementWizard } from "@/features/procurement-demand/ProcurementWizard";
import { ProcurementPlaza } from "@/features/procurement-demand/ProcurementPlaza";
import type { AgentBoardContext } from "@/features/procurement-demand/wizard-model";

const BUYER_STATUS_BADGE: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  verified: "bg-teal-100 text-teal-800",
  need_info: "bg-amber-100 text-amber-800",
  restricted: "bg-red-100 text-red-700",
};

const PARTNER_PORTAL_URL = process.env.NEXT_PUBLIC_PARTNER_PORTAL_URL || "http://localhost:3100";

interface RfqPageProps {
  /** 国家行业代理板块 id；有值时进入主站同一个 RFQ 向导的代理模式 */
  agentBoardId?: string;
  /** 刷新/续填时从 ?id= 恢复的草稿 id */
  editId?: number;
}

function RfqPageContent({ agentBoardId, editId }: RfqPageProps) {
  const { t } = useLocale();
  const [buyer, setBuyer] = useState<BuyerInfo | null>(null);
  const [checked, setChecked] = useState(!agentBoardId);
  const [agentBoard, setAgentBoard] = useState<AgentBoardContext | null>(null);
  const [agentChecked, setAgentChecked] = useState(!agentBoardId);
  const [agentError, setAgentError] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (agentBoardId) {
      setAgentChecked(false);
      setAgentError("");
      fetch(`/api/procurement/agent-context?boardId=${encodeURIComponent(agentBoardId)}`)
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as {
            board?: AgentBoardContext;
            error?: string;
          };
          if (!res.ok || !data.board) throw new Error(data.error || "加载代理板块失败");
          return data.board;
        })
        .then(async (board) => {
          // 从伙伴门户 SSO 进入时浏览器只有 HttpOnly refresh cookie、localStorage 没 token。
          // 先发一个 GET 让统一请求层用 cookie 换回 access token；否则向导第一次
          // 自动保存是 POST，401 不会自动重试，会误报「请先登录」。
          await fetchMyBuyer().catch(() => undefined);
          if (cancelled) return;
          setAgentBoard(board);
          setAgentChecked(true);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setAgentError(err instanceof Error ? err.message : "加载代理板块失败");
          setAgentChecked(true);
        });
      return () => {
        cancelled = true;
      };
    }

    fetchMyBuyer()
      .then((b) => { if (!cancelled) setBuyer(b); })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setChecked(true); });
    return () => { cancelled = true; };
  }, [agentBoardId]);

  if (agentBoardId) {
    if (!agentChecked) {
      return (
        <div className="-mx-4 -my-6 bg-[#F6F8FA] px-4 py-16 text-center text-sm text-secondary-500 sm:-mx-6 lg:-mx-8">
          正在加载代理板块…
        </div>
      );
    }
    if (!agentBoard) {
      return (
        <div className="-mx-4 -my-6 bg-[#F6F8FA] px-4 py-16 text-center sm:-mx-6 lg:-mx-8">
          <p className="text-sm font-semibold text-secondary-700">{agentError || "代理板块不存在或尚未生效"}</p>
          <p className="mt-2 text-xs text-secondary-400">请返回国家行业代理门户重新选择发布板块。</p>
        </div>
      );
    }

    return (
      <div className="-mx-4 -my-6 bg-[#F6F8FA] sm:-mx-6 lg:-mx-8">
        <div className="border-b border-secondary-200 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-lg font-extrabold text-secondary-900">发布采购需求</h1>
                <p className="mt-0.5 text-xs text-secondary-500">
                  国家行业代理 · {agentBoard.name}
                </p>
              </div>
              <Link
                href="/rfq"
                className="text-xs font-semibold text-secondary-400 hover:text-secondary-600"
              >
                主站采购方发布入口
              </Link>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary-600">
              <span>发布板块：{agentBoard.name}</span>
              <span className="rounded-full bg-teal-50 px-2 py-0.5 font-semibold text-teal-700">
                国家 / 地区已锁定：{agentBoard.countryName}
              </span>
            </div>
          </div>
        </div>

        <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6 lg:px-8">
          <ProcurementWizard
            editId={editId}
            agentBoard={agentBoard}
            onSubmitted={(projectId) => {
              const suffix = projectId ? `/${projectId}` : "";
              window.location.href = `${PARTNER_PORTAL_URL}/needs${suffix}`;
            }}
          />
        </div>
      </div>
    );
  }

  const statusCls = buyer ? BUYER_STATUS_BADGE[buyer.status] ?? "bg-secondary-100 text-secondary-600" : "";

  return (
    <div className="-mx-4 -my-6 bg-[#F6F8FA] sm:-mx-6 lg:-mx-8">
      <div className="border-b border-secondary-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-lg font-extrabold text-secondary-900">{t("pc_hero_title")}</h1>
              <p className="mt-0.5 text-xs text-secondary-500">{t("pc_hero_desc")}</p>
            </div>
          </div>

          {checked && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary-600">
              {buyer ? (
                <>
                  <span>{t("pc_buyer_org")}：{buyer.orgName}</span>
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${statusCls}`}>
                    {t(`pc_buyer_status_${buyer.status}`)}
                  </span>
                  <Link className="font-semibold text-teal-600 hover:underline" href="/settings/buyer">
                    {t("pc_buyer_manage")}
                  </Link>
                </>
              ) : (
                <>
                  <span>{t("pc_buyer_missing")}</span>
                  <Link className="font-semibold text-teal-600 hover:underline" href="/settings/buyer">
                    {t("pc_buyer_go_verify")}
                  </Link>
                </>
              )}
              <span className="text-secondary-400">{t("pc_buyer_hint")}</span>
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
        <ProcurementWizard />
        <ProcurementPlaza />
      </div>
    </div>
  );
}

export default function PageClient(props: RfqPageProps) {
  return <RfqPageContent {...props} />;
}
