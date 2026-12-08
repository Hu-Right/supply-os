"use client";

/**
 * 供应商「我的报价」
 *
 * @module app/(public)/settings/quotes/page-client
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/core/http";
import { useAuth } from "@/core/auth";
import { useLocale } from "@/core/i18n";

interface MyQuote {
  id: number;
  projectId: number;
  reference: string | null;
  titleZh: string | null;
  titleEn: string | null;
  projectStatus: string;
  status: string;
  currency: string;
  receiptNo: string | null;
  submittedAt: number | null;
  deadlineAt: number | null;
  total: string;
}

const STATUS_KEY: Record<string, string> = {
  draft: "quote_my_draft",
  submitted: "quote_my_submitted",
  withdrawn: "quote_my_withdrawn",
  awarded: "quote_my_awarded",
  not_awarded: "quote_my_not_awarded",
};

function fmt(epoch: number | null): string {
  return epoch ? new Date(epoch * 1000).toISOString().slice(0, 10) : "—";
}

export default function MyQuotesPageClient() {
  const { authReady, authUser } = useAuth();
  const { t } = useLocale();
  const [items, setItems] = useState<MyQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!authReady || !authUser) return;
    api<{ items: MyQuote[] }>("/api/procurement/responses")
      .then((r) => setItems(r.items ?? []))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [authReady, authUser]);

  if (!authReady || loading) return <p className="py-12 text-center text-sm text-secondary-400">{t("pc_loading")}</p>;
  if (!authUser) return <p className="py-12 text-center text-sm text-secondary-500">{t("quote_login")}</p>;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-secondary-900">{t("settingsMyQuotes")}</h2>
          <p className="mt-0.5 text-xs text-secondary-500">{t("quote_my_hint")}</p>
        </div>
        <Link href="/rfq" className="rounded-lg border border-secondary-300 px-3 py-1.5 text-xs font-semibold text-secondary-600 hover:bg-secondary-50">
          {t("quote_my_browse")}
        </Link>
      </div>

      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

      {items.length === 0 ? (
        <div className="rounded-xl border border-secondary-200 bg-white px-4 py-12 text-center text-sm text-secondary-400">
          {t("quote_my_empty")}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-secondary-200 bg-white">
          <div className="overflow-x-auto">
            <div className="min-w-[720px]">
              <div className="grid grid-cols-[1.8fr_100px_120px_110px_90px_90px] gap-2 bg-secondary-50 px-4 py-2 text-[11px] font-semibold text-secondary-500">
                <span>{t("quote_my_project")}</span>
                <span>{t("quote_my_status")}</span>
                <span>{t("quote_my_total")}</span>
                <span>{t("quote_my_deadline")}</span>
                <span>{t("quote_my_receipt")}</span>
                <span />
              </div>
              <div className="divide-y divide-secondary-100">
                {items.map((it) => (
                  <div key={it.id} className="grid grid-cols-[1.8fr_100px_120px_110px_90px_90px] items-center gap-2 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-secondary-800">{it.titleZh || it.titleEn || `#${it.projectId}`}</p>
                      <p className="truncate text-xs text-secondary-400">{it.reference ?? `#${it.projectId}`}</p>
                    </div>
                    <span className={`justify-self-start rounded-full px-2 py-0.5 text-xs font-semibold ${it.status === "awarded" ? "bg-teal-100 text-teal-800" : it.status === "submitted" ? "bg-blue-100 text-blue-800" : "bg-secondary-100 text-secondary-600"}`}>
                      {t(STATUS_KEY[it.status] ?? "quote_my_draft")}
                    </span>
                    <span className="font-semibold text-secondary-800">{it.total} {it.currency}</span>
                    <span className="text-xs text-secondary-500">{fmt(it.deadlineAt)}</span>
                    <span className="truncate text-xs text-secondary-500">{it.receiptNo ?? "—"}</span>
                    <Link href={`/rfq/${it.projectId}/quote`} className="justify-self-end text-xs font-semibold text-teal-700 hover:underline">
                      {it.status === "draft" || it.status === "withdrawn" ? t("quote_my_continue") : t("quote_my_view")}
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
