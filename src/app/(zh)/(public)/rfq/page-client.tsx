"use client";

/**
 * /rfq — 全球采购需求发布（新发布域，整体替换旧 RFQ 向导）
 * @module app/(public)/rfq/page-client
 * @description 页面组成：主体认证卡（七步流程第 1 步状态）+ 发布向导（第 2/3 步）+
 *              需求广场（第 7 步对外面）。供应商响应/报价面随旧域退役（P4 按全案重建）。
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale } from "@/core/i18n";
import { fetchMyBuyer, type BuyerInfo } from "@/features/procurement-demand/api";
import { ProcurementWizard } from "@/features/procurement-demand/ProcurementWizard";
import { ProcurementPlaza } from "@/features/procurement-demand/ProcurementPlaza";

const BUYER_STATUS_BADGE: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800",
  verified: "bg-teal-100 text-teal-800",
  need_info: "bg-amber-100 text-amber-800",
  restricted: "bg-red-100 text-red-700",
};

function RfqPageContent() {
  const { t } = useLocale();
  const [buyer, setBuyer] = useState<BuyerInfo | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchMyBuyer()
      .then((b) => { if (!cancelled) setBuyer(b); })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setChecked(true); });
    return () => { cancelled = true; };
  }, []);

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

export default function PageClient() {
  return <RfqPageContent />;
}
