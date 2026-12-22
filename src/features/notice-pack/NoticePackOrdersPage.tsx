"use client";

/**
 * 我的资料包（/notice-packs）— 用户查看单篇公告资料包进度与已交付文档
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/core/auth";
import { useLocale } from "@/core/i18n";
import { emitAppEvent } from "@/core/events";
import { fetchMyNoticePackOrders, type NoticePackOrder } from "./api";
import { NoticePackOrderProgress } from "./NoticePackExperience";

export function NoticePackOrdersPage() {
  const { authUser, authReady } = useAuth();
  const { t } = useLocale();
  const [orders, setOrders] = useState<NoticePackOrder[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetchMyNoticePackOrders();
      setOrders(res.list);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !authUser) return;
    void load();
  }, [authReady, authUser, load]);

  return (
    <div className="mx-auto max-w-[1100px] space-y-4 pb-24 md:pb-6">
      <div className="border border-slate-200 bg-white px-4 py-4 sm:px-5">
        <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">{t("noticePackMyTitle")}</h1>
        <p className="mt-1 text-xs text-slate-500 sm:text-sm">{t("noticePackMySubtitle")}</p>
      </div>

      {!authReady ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">{t("noticePackLoading")}</p>
      ) : !authUser ? (
        <div className="border border-slate-200 bg-white px-4 py-8 text-center">
          <p className="text-sm text-slate-600">{t("noticePackLoginHint")}</p>
          <button
            type="button"
            onClick={() => emitAppEvent("supply-os:require-login")}
            className="mt-3 rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
          >
            {t("noticePackLoginButton")}
          </button>
        </div>
      ) : orders === null && !failed ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">{t("noticePackLoading")}</p>
      ) : failed ? (
        <div className="border border-slate-200 bg-white px-4 py-8 text-center">
          <p className="text-sm text-rose-600">{t("noticePackLoadError")}</p>
          <button type="button" onClick={() => void load()} className="mt-3 rounded-lg border border-teal-600 px-4 py-2 text-xs font-bold text-teal-700 hover:bg-teal-50">
            {t("noticePackRetry")}
          </button>
        </div>
      ) : orders && orders.length === 0 ? (
        <div className="border border-slate-200 bg-white px-4 py-10 text-center">
          <p className="text-sm text-slate-500">{t("noticePackMyEmpty")}</p>
          <Link href="/procurement" className="mt-3 inline-block rounded-lg border border-teal-600 px-4 py-2 text-xs font-bold text-teal-700 hover:bg-teal-50">
            {t("noticePackBackToProcurement")}
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {(orders ?? []).map((order) => (
            <div key={order.orderNo} className="space-y-2">
              <NoticePackOrderProgress order={order} />
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-2xs text-slate-400">
                <span>{t("noticePackOrderNo")}{order.orderNo}</span>
                <Link href={`/procurement/notice/${order.noticeId}/detail`} className="font-semibold text-teal-700 hover:underline">
                  {t("noticePackViewNotice")}
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

NoticePackOrdersPage.displayName = "NoticePackOrdersPage";
