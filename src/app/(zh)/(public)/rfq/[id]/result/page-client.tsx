"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useLocale } from "@/core/i18n";
import { api } from "@/core/http";

interface SingleAward {
  kind: "single";
  award: {
    projectId: number;
    supplierId: number;
    company: string;
    amount: string | null;
    currency: string | null;
    reason: string;
    decidedAt: number;
    reference: string;
  };
}

interface LotAward {
  kind: "lot";
  reference: string;
  awards: Array<{
    id: number;
    lotId: number;
    lotNo: string;
    lotTitle: string;
    supplierId: number;
    company: string;
    amount: string | null;
    currency: string | null;
    reason: string;
    decidedAt: number;
  }>;
}

type PublicAwardResult = SingleAward | LotAward;

export default function RfqAwardResultPageClient() {
  const params = useParams<{ id: string }>();
  const { t } = useLocale();
  const projectId = Number(params?.id);
  const [result, setResult] = useState<PublicAwardResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!projectId || !Number.isFinite(projectId)) {
      setError(t("awardPublicNotFoundHint"));
      setLoading(false);
      return;
    }
    let cancelled = false;
    api<PublicAwardResult>(`/api/procurement/projects/${projectId}/result`)
      .then((data) => {
        if (!cancelled) setResult(data);
      })
      .catch(() => {
        if (!cancelled) setError(t("awardPublicNotFoundHint"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [projectId, t]);

  if (loading) {
    return <div className="mx-auto max-w-3xl px-4 py-16 text-center text-sm text-secondary-400">{t("pc_loading")}</div>;
  }

  if (!result) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="text-xl font-extrabold text-secondary-900">{t("awardPublicNotFound")}</h1>
        <p className="mt-2 text-sm text-secondary-500">{error || t("awardPublicNotFoundHint")}</p>
        <Link href="/" className="mt-5 inline-block text-sm font-semibold text-teal-700 underline">
          {t("awardPublicBack")}
        </Link>
      </div>
    );
  }

  const reference = result.kind === "single" ? result.award.reference : result.reference;
  const formatDate = (sec: number) => new Date(sec * 1000).toLocaleDateString();

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-extrabold text-secondary-900">{t("awardPublicTitle")}</h1>
      <p className="mt-1 text-sm text-secondary-500">{t("awardPublicSubtitle")}</p>

      <section className="mt-5 rounded-xl border border-secondary-200 bg-white p-5">
        <dl className="grid gap-1 text-sm text-secondary-700">
          <div>
            <dt className="inline font-semibold">{t("awardPublicReference")}: </dt>
            <dd className="inline">{reference}</dd>
          </div>
        </dl>

        {result.kind === "single" ? (
          <div className="mt-4 grid gap-3">
            <div>
              <div className="text-xs font-semibold text-secondary-500">{t("awardPublicWinner")}</div>
              <div className="mt-1 text-lg font-bold text-secondary-900">{result.award.company}</div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <div className="text-xs font-semibold text-secondary-500">{t("awardPublicAmount")}</div>
                <div className="mt-1 text-sm font-semibold text-teal-700">
                  {result.award.amount ?? "—"} {result.award.currency ?? ""}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-secondary-500">{t("awardPublicDecidedAt")}</div>
                <div className="mt-1 text-sm">{formatDate(result.award.decidedAt)}</div>
              </div>
            </div>
            <div>
              <div className="text-xs font-semibold text-secondary-500">{t("awardPublicReason")}</div>
              <p className="mt-1 whitespace-pre-line text-sm leading-6 text-secondary-700">{result.award.reason}</p>
            </div>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs text-secondary-500">
                <tr className="border-b border-secondary-100">
                  <th className="py-2 pr-3 font-semibold">{t("awardPublicLot")}</th>
                  <th className="py-2 pr-3 font-semibold">{t("awardPublicWinner")}</th>
                  <th className="py-2 font-semibold">{t("awardPublicAmount")}</th>
                </tr>
              </thead>
              <tbody>
                {result.awards.map((award) => (
                  <tr key={award.id} className="border-b border-secondary-100 align-top">
                    <td className="py-2 pr-3">
                      <div className="font-semibold">{award.lotNo}</div>
                      <div className="text-xs text-secondary-500">{award.lotTitle}</div>
                    </td>
                    <td className="py-2 pr-3">
                      <div>{award.company}</div>
                      <div className="mt-1 text-xs text-secondary-500">{award.reason}</div>
                    </td>
                    <td className="py-2 font-semibold text-teal-700">
                      {award.amount ?? "—"} {award.currency ?? ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
