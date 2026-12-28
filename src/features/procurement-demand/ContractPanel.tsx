"use client";

/**
 * 中标合同与基础履约面板。
 *
 * buyer：生成合同草稿、发出、确认履约完成、取消；
 * supplier：查看合同、接受已发出的合同。
 */
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "@/core/i18n";
import {
  fetchProjectContracts,
  generateProjectContracts,
  transitionContract,
  type ProcurementContract,
} from "./contracts-api";

const STATUS_CLASS: Record<string, string> = {
  draft: "bg-secondary-100 text-secondary-600",
  issued: "bg-sky-100 text-sky-800",
  accepted: "bg-teal-100 text-teal-800",
  completed: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-rose-100 text-rose-700",
};

export function ContractPanel({
  projectId,
  mode,
}: {
  projectId: number;
  mode: "buyer" | "supplier";
}) {
  const { t } = useLocale();
  const [contracts, setContracts] = useState<ProcurementContract[]>([]);
  const [canGenerate, setCanGenerate] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await fetchProjectContracts(projectId);
      setContracts(result.contracts);
      setCanGenerate(result.canGenerate);
      setError("");
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setLoading(false);
    }
  }, [projectId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const generate = async () => {
    setBusy("generate");
    setError("");
    setNotice("");
    try {
      const result = await generateProjectContracts(projectId);
      await load();
      setNotice(t("pc_contract_generated", { count: result.created }));
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(null);
    }
  };

  const act = async (
    contract: ProcurementContract,
    action: "issue" | "accept" | "complete" | "cancel",
  ) => {
    let reason: string | undefined;
    if (action === "cancel") {
      const input = window.prompt(t("pc_contract_cancel_prompt"), "");
      if (input === null) return;
      if (input.trim().length < 4) {
        setError(t("pc_contract_cancel_reason_required"));
        return;
      }
      reason = input.trim();
    } else if (!window.confirm(t("pc_contract_confirm_action"))) {
      return;
    }
    setBusy(`${contract.id}:${action}`);
    setError("");
    setNotice("");
    try {
      await transitionContract(contract.id, action, reason);
      await load();
      setNotice(t(`pc_contract_${action}_ok`));
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <section className="rounded-2xl border border-secondary-200 bg-white p-5 text-sm text-secondary-400">
        {t("pc_loading")}
      </section>
    );
  }

  return (
    <section id="contracts" className="rounded-2xl border border-secondary-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-secondary-900">{t("pc_contract_title")}</h2>
          <p className="mt-1 text-xs leading-5 text-secondary-500">{t("pc_contract_hint")}</p>
        </div>
        {mode === "buyer" && canGenerate && (
          <button
            type="button"
            onClick={() => void generate()}
            disabled={busy != null}
            className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            {t("pc_contract_generate")}
          </button>
        )}
      </div>

      {error && <p className="mt-3 text-xs font-semibold text-red-600">{error}</p>}
      {notice && <p className="mt-3 text-xs font-semibold text-teal-700">{notice}</p>}

      {contracts.length === 0 ? (
        <p className="mt-4 text-sm text-secondary-400">
          {t(mode === "buyer" ? "pc_contract_empty" : "pc_contract_supplier_empty")}
        </p>
      ) : (
        <div className="mt-4 grid gap-3">
          {contracts.map((contract) => {
            const status = contract.status;
            return (
              <article key={contract.id} className="rounded-xl border border-secondary-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-secondary-400">{contract.contractNo}</p>
                    <h3 className="mt-0.5 text-sm font-bold text-secondary-900">{contract.title}</h3>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CLASS[status] ?? "bg-secondary-100"}`}>
                    {t(`pc_contract_status_${status}`)}
                  </span>
                </div>
                <dl className="mt-3 grid gap-1.5 text-xs text-secondary-600 sm:grid-cols-2">
                  <div><dt className="inline font-semibold">{t("pc_contract_supplier")}: </dt><dd className="inline">{contract.supplierName || `#${contract.supplierId}`}</dd></div>
                  <div><dt className="inline font-semibold">{t("pc_contract_amount")}: </dt><dd className="inline">{contract.amount ?? "—"} {contract.currency}</dd></div>
                  <div><dt className="inline font-semibold">{t("pc_contract_delivery_due")}: </dt><dd className="inline">{contract.deliveryDueDate || t("pc_contract_by_requirement")}</dd></div>
                  <div><dt className="inline font-semibold">{t("pc_contract_payment_terms")}: </dt><dd className="inline">{contract.paymentTerms || t("pc_contract_by_requirement")}</dd></div>
                </dl>
                {contract.scope && (
                  <p className="mt-3 whitespace-pre-line rounded-lg bg-secondary-50 px-3 py-2 text-xs leading-5 text-secondary-600">
                    {contract.scope}
                  </p>
                )}
                {contract.cancelReason && (
                  <p className="mt-2 text-xs text-rose-600">{t("pc_contract_cancel_reason")}: {contract.cancelReason}</p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {mode === "buyer" && status === "draft" && (
                    <button
                      type="button"
                      disabled={busy != null}
                      onClick={() => void act(contract, "issue")}
                      className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {t("pc_contract_issue")}
                    </button>
                  )}
                  {mode === "supplier" && status === "issued" && (
                    <button
                      type="button"
                      disabled={busy != null}
                      onClick={() => void act(contract, "accept")}
                      className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {t("pc_contract_accept")}
                    </button>
                  )}
                  {mode === "buyer" && status === "accepted" && (
                    <button
                      type="button"
                      disabled={busy != null}
                      onClick={() => void act(contract, "complete")}
                      className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {t("pc_contract_complete")}
                    </button>
                  )}
                  {mode === "buyer" && (status === "draft" || status === "issued") && (
                    <button
                      type="button"
                      disabled={busy != null}
                      onClick={() => void act(contract, "cancel")}
                      className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-50"
                    >
                      {t("pc_contract_cancel")}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
