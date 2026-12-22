"use client";

/**
 * 单篇公告资料包 · 详情页入口与进度
 *
 * @description 2026-12-21 口径：
 *              - 只对登录后仍被锁定的用户展示；满 15 秒活跃停留直接弹出购买弹窗；
 *              - ¥500 购买后由专属客服人工对接，按公告实际情况制作 4 份资料；
 *              - 每次进入公告详情最多弹一次（用户关闭后本页不再重复）；
 *              - 已购买用户看到订单进度与交付物，不再弹购买提示。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLocale } from "@/core/i18n";
import { useOptionalAuth } from "@/core/auth";
import { downloadFile } from "@/core/http";
import { getOrderStatus, mockPaid } from "@/core/payment/api";
import PaymentModalCore from "@/shared/components/PaymentModalCore";
import { Modal } from "@/shared/ui";
import { NOTICE_PACK_CURRENCY, NOTICE_PACK_DOCS, NOTICE_PACK_PRICE } from "@/shared/constants/notice-pack";
import {
  createNoticePackOrder,
  fetchNoticePackOrder,
  noticePackDeliverableUrl,
  type NoticePackDeliverable,
  type NoticePackOrder,
} from "./api";

const DWELL_SECONDS = 15;

const DOC_DESC_KEYS: Record<string, string> = {
  procurement_detail: "noticePackDocProcurementDesc",
  website_guide: "noticePackDocWebsiteDesc",
  competitor_research: "noticePackDocCompetitorDesc",
  buyer_analysis: "noticePackDocBuyerDesc",
};

function statusKey(status: string): string {
  switch (status) {
    case "awaiting_assignment": return "noticePackStatusAwaiting";
    case "assigned": return "noticePackStatusAssigned";
    case "in_progress": return "noticePackStatusInProgress";
    case "delivered": return "noticePackStatusDelivered";
    case "refunded": return "noticePackStatusRefunded";
    default: return "noticePackStatusPending";
  }
}

interface Props {
  noticeId: number;
  noticeTitle: string;
  isLoggedIn: boolean;
  locked: boolean;
}

export function NoticePackOrderProgress({ order }: { order: NoticePackOrder }) {
  const { t } = useLocale();
  const deliveredCount = order.deliverables.filter((d) => d.status === "delivered").length;
  const handleDownload = (doc: NoticePackDeliverable) => {
    const meta = NOTICE_PACK_DOCS.find((d) => d.code === doc.docType);
    const fallback = `${meta ? t(meta.i18nKey) : doc.docType}.pdf`;
    void downloadFile(noticePackDeliverableUrl(order.orderNo, doc.docType), doc.originalName || fallback);
  };
  return (
    <section className="rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-4 sm:px-5" aria-label={t("noticePackPurchasedTitle")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-teal-700 px-2 py-0.5 text-3xs font-bold text-white">{t("noticePackPurchasedTitle")}</span>
            <span className="text-2xs font-bold text-teal-800">{t(statusKey(order.status))}</span>
          </div>
          <p className="mt-1.5 line-clamp-2 text-sm font-bold text-slate-800">{order.noticeTitle}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            <span>{t("noticePackAgentLabel")}{order.assignedTo || t("noticePackAgentPending")}</span>
            <span>{t("noticePackDeliveredCount", { count: deliveredCount })}</span>
          </div>
        </div>
        <Link href="/notice-packs" className="shrink-0 rounded-lg border border-teal-600 px-3 py-1.5 text-xs font-bold text-teal-700 hover:bg-teal-50">
          {t("noticePackViewAll")}
        </Link>
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {NOTICE_PACK_DOCS.map((doc) => {
          const d = order.deliverables.find((x) => x.docType === doc.code);
          const delivered = d?.status === "delivered";
          return (
            <li key={doc.code} className="flex items-center justify-between gap-2 rounded-lg border border-teal-100 bg-white px-3 py-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={delivered ? "text-teal-600" : "text-slate-300"} aria-hidden>●</span>
                <span className="truncate font-semibold text-slate-700">{t(doc.i18nKey)}</span>
              </span>
              {delivered ? (
                <button type="button" onClick={() => d && handleDownload(d)} className="shrink-0 font-bold text-teal-700 underline-offset-2 hover:underline">
                  {t("noticePackDownload")}
                </button>
              ) : (
                <span className="shrink-0 text-2xs text-slate-400">{t("noticePackDocPending")}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function NoticePackExperience({ noticeId, noticeTitle, isLoggedIn, locked }: Props) {
  const { t } = useLocale();
  const auth = useOptionalAuth();
  const authUser = auth?.authUser ?? null;
  const enabled = isLoggedIn && locked && Boolean(authUser);
  const phoneReady = Boolean(authUser?.phone && Number(authUser.phoneVerified) === 1);

  const [order, setOrder] = useState<NoticePackOrder | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "error">("loading");
  const [offerEligible, setOfferEligible] = useState(false);
  const [stage, setStage] = useState<"closed" | "details" | "pay">("closed");

  const activeSecondsRef = useRef(0);
  const promptShownRef = useRef(false);
  const paymentSucceededRef = useRef(false);

  const refreshOrder = useCallback(async () => {
    try {
      const res = await fetchNoticePackOrder(noticeId);
      setOrder(res.order);
    } catch {
      // 刷新失败不把已支付状态清空；运营/钱包页仍可查
    }
  }, [noticeId]);

  useEffect(() => {
    if (!enabled) {
      setLoadState("ok");
      setOrder(null);
      return;
    }
    let alive = true;
    setLoadState("loading");
    fetchNoticePackOrder(noticeId)
      .then((res) => {
        if (!alive) return;
        setOrder(res.order);
        setLoadState("ok");
      })
      .catch(() => {
        if (alive) setLoadState("error");
      });
    return () => { alive = false; };
  }, [enabled, noticeId]);

  useEffect(() => {
    if (!enabled || loadState !== "ok" || order || promptShownRef.current) {
      setOfferEligible(false);
      return;
    }
    // 每次进入公告详情都可以提示一次，不再用 localStorage / sessionStorage 冷却挡住。
    setOfferEligible(true);
  }, [enabled, loadState, order]);

  const showOffer = useCallback(() => {
    if (!offerEligible || order || promptShownRef.current) return;
    promptShownRef.current = true;
    setStage("details");
  }, [offerEligible, order]);

  // 15 秒活跃停留：仅页面在前台计时；切到后台暂停
  useEffect(() => {
    if (!offerEligible || order || stage !== "closed") return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      activeSecondsRef.current += 1;
      if (activeSecondsRef.current >= DWELL_SECONDS) showOffer();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [offerEligible, order, stage, showOffer]);

  const closeOffer = () => {
    promptShownRef.current = true;
    setOfferEligible(false);
    setStage("closed");
  };
  const openPayment = () => {
    if (!phoneReady) return;
    paymentSucceededRef.current = false;
    setStage("pay");
  };

  const handlePaymentClose = () => {
    if (paymentSucceededRef.current) {
      setOfferEligible(false);
      setStage("closed");
    } else {
      setStage("details");
    }
  };

  const summaryNode = useMemo(() => (
    <div className="space-y-1.5">
      <div className="line-clamp-2 text-sm font-bold text-slate-800">{order?.noticeTitle || noticeTitle}</div>
      <div className="text-xs text-slate-500">{t("noticePackModalSubtitleShort")}</div>
      <div className="text-2xl font-black text-slate-900">¥{NOTICE_PACK_PRICE}</div>
      <div className="text-xs font-semibold text-teal-700">{t("noticePackSlaShort")}</div>
    </div>
  ), [order?.noticeTitle, noticeTitle, t]);

  if (!enabled) return null;

  if (order) return <NoticePackOrderProgress order={order} />;

  return (
    <>
      {stage === "details" ? (
        <Modal open onClose={closeOffer} title={t("noticePackModalTitle")} className="max-w-xl">
          <div className="space-y-4">
            <div>
              <p className="line-clamp-2 text-sm font-bold text-slate-800">{noticeTitle}</p>
              <p className="mt-1 text-xs leading-5 text-slate-500">{t("noticePackModalSubtitle")}</p>
            </div>
            <ul className="space-y-2">
              {NOTICE_PACK_DOCS.map((doc) => (
                <li key={doc.code} className="flex gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <span className="mt-0.5 shrink-0 text-teal-600">✓</span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800">{t(doc.i18nKey)}</p>
                    <p className="mt-0.5 text-xs leading-5 text-slate-500">{t(DOC_DESC_KEYS[doc.code])}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
              {t("noticePackPriceTag", { price: NOTICE_PACK_PRICE })} · {t("noticePackServiceNote")}
            </div>
            <div className="rounded-lg border border-teal-100 bg-teal-50 px-3 py-2 text-xs leading-5 text-teal-800">
              {t("noticePackSlaText")}
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-5">
              {phoneReady ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">
                    {t("noticePackPhoneWillContact", { phone: authUser?.phone || "" })}
                  </span>
                  <Link href="/settings/security" className="font-bold text-teal-700 hover:underline">
                    {t("noticePackPhoneEdit")}
                  </Link>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-rose-700">{t("noticePackPhoneRequired")}</span>
                  <Link href="/settings/security" className="font-bold text-teal-700 hover:underline">
                    {t("noticePackBindPhone")}
                  </Link>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button type="button" onClick={closeOffer} className="px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800">
                {t("noticePackClose")}
              </button>
              <button
                type="button"
                onClick={openPayment}
                disabled={!phoneReady}
                className={`rounded-lg px-3 py-2 text-xs font-bold ${
                  phoneReady
                    ? "bg-amber-500 text-white hover:bg-amber-600"
                    : "cursor-not-allowed bg-slate-300 text-slate-500"
                }`}
              >
                {t("noticePackBuyCta", { price: NOTICE_PACK_PRICE })}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {stage === "pay" ? (
        <PaymentModalCore
          onClose={handlePaymentClose}
          title={t("noticePackPaymentTitle")}
          amount={NOTICE_PACK_PRICE}
          currency={NOTICE_PACK_CURRENCY}
          summaryNode={summaryNode}
          onCreateOrder={(provider) => createNoticePackOrder(noticeId, {
            provider,
          })}
          onQueryStatus={(orderNo) => getOrderStatus(orderNo)}
          onMockConfirm={process.env.NODE_ENV === "development" ? mockPaid : undefined}
          onSuccess={() => {
            paymentSucceededRef.current = true;
            void refreshOrder();
          }}
          texts={{
            successDesc: t("noticePackPaymentSuccessDesc"),
            waitingDesc: t("noticePackPaymentWaitingDesc"),
          }}
        />
      ) : null}
    </>
  );
}

NoticePackExperience.displayName = "NoticePackExperience";
