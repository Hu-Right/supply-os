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
  createContractMilestone,
  deleteMilestoneFile,
  fetchProjectContracts,
  generateProjectContracts,
  transitionContract,
  transitionContractMilestone,
  uploadMilestoneFile,
  type ContractMilestone,
  type ProcurementContract,
} from "./contracts-api";

const STATUS_CLASS: Record<string, string> = {
  draft: "bg-secondary-100 text-secondary-600",
  issued: "bg-sky-100 text-sky-800",
  accepted: "bg-teal-100 text-teal-800",
  completed: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-rose-100 text-rose-700",
};

const MILESTONE_STATUS_CLASS: Record<string, string> = {
  pending: "bg-secondary-100 text-secondary-600",
  submitted: "bg-sky-100 text-sky-800",
  accepted: "bg-teal-100 text-teal-800",
  rejected: "bg-rose-100 text-rose-700",
};

function MilestoneCreateForm({
  contractId,
  onCreated,
}: {
  contractId: number;
  onCreated: () => void | Promise<void>;
}) {
  const { t } = useLocale();
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [description, setDescription] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    const text = title.trim();
    if (text.length < 2) {
      setError(t("pc_contract_milestone_required"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await createContractMilestone(contractId, {
        title: text,
        description: description.trim() || undefined,
        dueDate: dueDate || null,
        paymentAmount: paymentAmount.trim() || null,
      });
      setTitle("");
      setDueDate("");
      setDescription("");
      setPaymentAmount("");
      await onCreated();
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-lg border border-secondary-200 bg-secondary-50 p-3">
      <div className="grid gap-2 sm:grid-cols-[1.2fr_160px]">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={200}
          disabled={busy}
          placeholder={t("pc_contract_milestone_title_ph")}
          className="rounded-lg border border-secondary-300 bg-white px-3 py-2 text-xs"
        />
        <input
          type="date"
          value={dueDate}
          onChange={(event) => setDueDate(event.target.value)}
          disabled={busy}
          placeholder={t("pc_contract_milestone_due_ph")}
          className="rounded-lg border border-secondary-300 bg-white px-3 py-2 text-xs"
        />
      </div>
      <input
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        maxLength={1000}
        disabled={busy}
        placeholder={t("pc_contract_milestone_desc_ph")}
        className="mt-2 w-full rounded-lg border border-secondary-300 bg-white px-3 py-2 text-xs"
      />
      <input
        type="number"
        min="0"
        step="0.01"
        value={paymentAmount}
        onChange={(event) => setPaymentAmount(event.target.value)}
        maxLength={24}
        disabled={busy}
        placeholder={t("pc_contract_milestone_payment_ph")}
        className="mt-2 w-full rounded-lg border border-secondary-300 bg-white px-3 py-2 text-xs sm:w-64"
      />
      {error && <p className="mt-2 text-xs font-semibold text-red-600">{error}</p>}
      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy}
        className="mt-2 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-700 disabled:opacity-50"
      >
        {t("pc_contract_milestone_create")}
      </button>
    </div>
  );
}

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

  const actMilestone = async (
    milestone: ContractMilestone,
    action: "submit" | "accept" | "reject" | "pay",
  ) => {
    let note: string | undefined;
    if (action === "submit" || action === "reject") {
      const input = window.prompt(
        t(action === "submit" ? "pc_contract_milestone_submit_prompt" : "pc_contract_milestone_reject_prompt"),
        "",
      );
      if (input === null) return;
      if (input.trim().length < 4) {
        setError(t("pc_contract_milestone_note_required"));
        return;
      }
      note = input.trim();
    } else if (!window.confirm(t("pc_contract_confirm_action"))) {
      return;
    }
    setBusy(`m:${milestone.id}:${action}`);
    setError("");
    setNotice("");
    try {
      await transitionContractMilestone(milestone.id, action, note);
      await load();
      setNotice(t(`pc_contract_milestone_${action}_ok`));
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(null);
    }
  };

  const uploadEvidence = async (milestoneId: number, file: File) => {
    if (file.size > 20 * 1024 * 1024) {
      setError(t("pc_contract_milestone_file_too_large"));
      return;
    }
    setBusy(`file:${milestoneId}`);
    setError("");
    setNotice("");
    try {
      await uploadMilestoneFile(milestoneId, file);
      await load();
      setNotice(t("pc_contract_milestone_file_ok"));
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(null);
    }
  };

  const removeEvidence = async (milestoneId: number, fileId: number) => {
    if (!window.confirm(t("pc_contract_milestone_file_delete_confirm"))) return;
    setBusy(`file-del:${fileId}`);
    setError("");
    setNotice("");
    try {
      await deleteMilestoneFile(milestoneId, fileId);
      await load();
      setNotice(t("pc_contract_milestone_file_delete_ok"));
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
                {(status === "accepted" || contract.milestones.length > 0) && (
                  <div className="mt-4 border-t border-secondary-100 pt-3">
                    <h4 className="text-xs font-bold text-secondary-800">{t("pc_contract_milestones_title")}</h4>
                    {contract.milestones.length === 0 ? (
                      <p className="mt-2 text-xs leading-5 text-secondary-400">{t("pc_contract_milestones_empty")}</p>
                    ) : (
                      <div className="mt-2 grid gap-2">
                        {contract.milestones.map((milestone) => (
                          <div key={milestone.id} className="rounded-lg border border-secondary-200 bg-secondary-50 p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-secondary-800">{milestone.title}</span>
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${MILESTONE_STATUS_CLASS[milestone.status] ?? "bg-secondary-100"}`}>
                                {t(`pc_contract_milestone_status_${milestone.status}`)}
                              </span>
                            </div>
                            {milestone.dueDate && (
                              <p className="mt-1 text-[11px] text-secondary-500">
                                {t("pc_contract_milestone_due_label")}: {milestone.dueDate}
                              </p>
                            )}
                            {milestone.description && (
                              <p className="mt-1 whitespace-pre-line text-xs text-secondary-600">{milestone.description}</p>
                            )}
                            {milestone.paymentAmount && (
                              <p className="mt-1 text-xs text-secondary-600">
                                <span className="font-semibold">{t("pc_contract_milestone_payment_label")}: </span>
                                {milestone.paymentAmount} {contract.currency}
                                {" · "}
                                {t(`pc_contract_milestone_payment_${milestone.paymentStatus}`)}
                              </p>
                            )}
                            {(milestone.files ?? []).length > 0 && (
                              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-semibold text-secondary-600">
                                  {t("pc_contract_milestone_files_title")}:
                                </span>
                                {(milestone.files ?? []).map((file) => (
                                  <span key={file.id} className="inline-flex items-center gap-1">
                                    <a
                                      href={file.fileUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="rounded border border-secondary-200 bg-secondary-50 px-2 py-0.5 text-teal-700 underline"
                                    >
                                      {file.filename}
                                    </a>
                                    {mode === "supplier"
                                      && (milestone.status === "pending" || milestone.status === "rejected") && (
                                        <button
                                          type="button"
                                          disabled={busy != null}
                                          onClick={() => void removeEvidence(milestone.id, file.id)}
                                          className="text-xs text-rose-600 disabled:opacity-50"
                                        >
                                          {busy === `file-del:${file.id}`
                                            ? t("pc_contract_milestone_file_deleting")
                                            : t("pc_contract_milestone_file_delete")}
                                        </button>
                                      )}
                                  </span>
                                ))}
                              </div>
                            )}
                            {milestone.submissionNote && (
                              <p className="mt-1 text-xs text-secondary-600">
                                <span className="font-semibold">{t("pc_contract_milestone_submission_note")}: </span>
                                {milestone.submissionNote}
                              </p>
                            )}
                            {milestone.reviewNote && (
                              <p className="mt-1 text-xs text-secondary-600">
                                <span className="font-semibold">{t("pc_contract_milestone_review_note")}: </span>
                                {milestone.reviewNote}
                              </p>
                            )}
                            <div className="mt-2 flex flex-wrap gap-2">
                              {mode === "supplier" && (milestone.status === "pending" || milestone.status === "rejected") && (
                                <>
                                <button
                                  type="button"
                                  disabled={busy != null}
                                  onClick={() => void actMilestone(milestone, "submit")}
                                  className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                                >
                                  {t("pc_contract_milestone_submit")}
                                </button>
                                <label
                                  className="cursor-pointer rounded-lg border border-secondary-300 px-3 py-1.5 text-xs font-semibold text-secondary-700 disabled:opacity-50"
                                  title={t("pc_contract_milestone_file_hint")}
                                >
                                  {busy === `file:${milestone.id}`
                                    ? t("pc_contract_milestone_file_uploading")
                                    : t("pc_contract_milestone_file_add")}
                                  <input
                                    type="file"
                                    className="hidden"
                                    disabled={busy != null}
                                    accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.zip"
                                    onChange={(event) => {
                                      const file = event.target.files?.[0];
                                      event.target.value = "";
                                      if (file) void uploadEvidence(milestone.id, file);
                                    }}
                                  />
                                </label>
                                </>
                              )}
                              {mode === "buyer" && milestone.status === "submitted" && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy != null}
                                    onClick={() => void actMilestone(milestone, "accept")}
                                    className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                                  >
                                    {t("pc_contract_milestone_accept")}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy != null}
                                    onClick={() => void actMilestone(milestone, "reject")}
                                    className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-50"
                                  >
                                    {t("pc_contract_milestone_reject")}
                                  </button>
                                </>
                              )}
                              {mode === "buyer"
                                && milestone.status === "accepted"
                                && milestone.paymentAmount
                                && milestone.paymentStatus === "pending" && (
                                  <button
                                    type="button"
                                    disabled={busy != null}
                                    onClick={() => void actMilestone(milestone, "pay")}
                                    className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                                  >
                                    {t("pc_contract_milestone_pay")}
                                  </button>
                                )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {mode === "buyer" && status === "accepted" && (
                      <MilestoneCreateForm
                        contractId={contract.id}
                        onCreated={async () => {
                          await load();
                          setNotice(t("pc_contract_milestone_created"));
                        }}
                      />
                    )}
                  </div>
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
                  {mode === "buyer"
                    && status === "accepted"
                    && contract.milestones.every((milestone) => milestone.status === "accepted") && (
                    <button
                      type="button"
                      disabled={busy != null}
                      onClick={() => void act(contract, "complete")}
                      className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {t("pc_contract_complete")}
                    </button>
                  )}
                  {mode === "buyer"
                    && status === "accepted"
                    && contract.milestones.some((milestone) => milestone.status !== "accepted") && (
                      <p className="text-xs text-amber-700">{t("pc_contract_milestone_pending_completion")}</p>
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
