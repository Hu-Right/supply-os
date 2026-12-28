"use client";

/**
 * 已发布 RFQ 的补遗 / 更正入口。
 *
 * 只开放不改变采购范围、供应商资格、评标办法的澄清或文字更正；
 * 每次提交由服务端追加补遗事件和公告版本，公开详情同步显示。
 */
import { useState } from "react";
import { useLocale } from "@/core/i18n";
import { publishAddendum } from "@/features/procurement-demand/api";

export function AddendumPanel({
  projectId,
  onPublished,
}: {
  projectId: number;
  onPublished: () => void | Promise<void>;
}) {
  const { t } = useLocale();
  const [changeType, setChangeType] = useState<"clarification" | "correction">("clarification");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const submit = async () => {
    setError("");
    setSuccess("");
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if (
      trimmedTitle.length < 2
      || trimmedTitle.length > 120
      || trimmedBody.length < 4
      || trimmedBody.length > 4000
      || !attested
    ) {
      setError(t("pc_addendum_required"));
      return;
    }
    setBusy(true);
    try {
      const result = await publishAddendum(projectId, {
        title: trimmedTitle,
        body: trimmedBody,
        changeType,
        nonSubstantiveAttestation: attested,
      });
      setSuccess(t("pc_addendum_success", { version: result.noticeVersion }));
      setTitle("");
      setBody("");
      setAttested(false);
      await onPublished();
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
      <h2 className="text-base font-extrabold text-secondary-900">{t("pc_addendum_title")}</h2>
      <p className="mt-1 text-xs leading-5 text-secondary-600">{t("pc_addendum_hint")}</p>

      <div className="mt-4 grid gap-3">
        <label className="grid gap-1 text-xs font-semibold text-secondary-700">
          {t("pc_addendum_type")}
          <select
            value={changeType}
            onChange={(event) => setChangeType(event.target.value as "clarification" | "correction")}
            disabled={busy}
            className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-normal sm:w-56"
          >
            <option value="clarification">{t("pc_addendum_type_clarification")}</option>
            <option value="correction">{t("pc_addendum_type_correction")}</option>
          </select>
        </label>

        <label className="grid gap-1 text-xs font-semibold text-secondary-700">
          {t("pc_addendum_title_label")}
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            disabled={busy}
            className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-normal"
          />
        </label>

        <label className="grid gap-1 text-xs font-semibold text-secondary-700">
          {t("pc_addendum_body_label")}
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={4000}
            rows={5}
            disabled={busy}
            className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-normal"
          />
        </label>

        <label className="flex items-start gap-2 text-xs leading-5 text-secondary-700">
          <input
            type="checkbox"
            checked={attested}
            onChange={(event) => setAttested(event.target.checked)}
            disabled={busy}
            className="mt-0.5"
          />
          <span>{t("pc_addendum_attestation")}</span>
        </label>

        <p className="rounded-lg bg-white/70 px-3 py-2 text-[11px] leading-5 text-secondary-500">
          {t("pc_addendum_major_warning")}
        </p>

        {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
        {success && <p className="text-xs font-semibold text-teal-700">{success}</p>}

        <div>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy}
            className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
          >
            {t("pc_addendum_submit")}
          </button>
        </div>
      </div>
    </section>
  );
}
