"use client";

/**
 * RFQ 提问与答疑。
 *
 * public：只读公开答复；supplier：可提交新问题并看自己的待答复问题；
 * buyer：可看到全部问题，并对未答复问题发布公开答复。
 */
import { useEffect, useState } from "react";
import { useLocale } from "@/core/i18n";
import {
  answerProjectQuestion,
  askProjectQuestion,
  type ProjectQuestion,
} from "./api";

function QuestionMeta({ question }: { question: ProjectQuestion }) {
  const { t } = useLocale();
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]">
      <span className="rounded bg-secondary-100 px-1.5 py-0.5 font-semibold text-secondary-600">
        {t(question.status === "answered" ? "pc_qa_answered" : "pc_qa_pending")}
      </span>
      {question.mine && (
        <span className="rounded bg-teal-50 px-1.5 py-0.5 font-semibold text-teal-700">
          {t("pc_qa_mine")}
        </span>
      )}
      <span className="text-secondary-400">{t("pc_qa_anonymous")}</span>
    </div>
  );
}

function AnswerForm({
  questionId,
  onAnswered,
}: {
  questionId: number;
  onAnswered: (questionId: number, answer: string, answeredAt: number) => void;
}) {
  const { t } = useLocale();
  const [answer, setAnswer] = useState("");
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    const text = answer.trim();
    if (text.length < 4 || text.length > 2000 || !attested) {
      setError(t("pc_qa_answer_required"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await answerProjectQuestion(questionId, {
        answer: text,
        nonSubstantiveAttestation: true,
      });
      onAnswered(questionId, text, result.answeredAt);
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
      <label className="grid gap-1 text-xs font-semibold text-secondary-700">
        {t("pc_qa_answer_label")}
        <textarea
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          rows={3}
          maxLength={2000}
          disabled={busy}
          placeholder={t("pc_qa_answer_ph")}
          className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-normal"
        />
      </label>
      <label className="mt-2 flex items-start gap-2 text-xs leading-5 text-secondary-700">
        <input
          type="checkbox"
          checked={attested}
          onChange={(event) => setAttested(event.target.checked)}
          disabled={busy}
          className="mt-0.5"
        />
        <span>{t("pc_qa_attestation")}</span>
      </label>
      {error && <p className="mt-2 text-xs font-semibold text-red-600">{error}</p>}
      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy}
        className="mt-2 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
      >
        {t("pc_qa_answer_submit")}
      </button>
    </div>
  );
}

export function ProjectQuestionsPanel({
  projectId,
  mode,
  questions,
  projectStatus,
  deadlineAt,
  askDeadlineAt,
}: {
  projectId: number;
  mode: "public" | "supplier" | "buyer";
  questions: ProjectQuestion[];
  projectStatus: string;
  deadlineAt: number | null;
  /** 供应商新提问截止；不传时沿用 deadlineAt */
  askDeadlineAt?: number | null;
}) {
  const { t } = useLocale();
  const [items, setItems] = useState(questions);
  const [askText, setAskText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const canInteract = projectStatus === "published"
    && deadlineAt != null
    && deadlineAt > Math.floor(Date.now() / 1000);
  const askDeadline = askDeadlineAt === undefined ? deadlineAt : askDeadlineAt;
  const canAsk = projectStatus === "published"
    && askDeadline != null
    && askDeadline > Math.floor(Date.now() / 1000);

  useEffect(() => {
    setItems(questions);
  }, [questions]);

  const ask = async () => {
    const text = askText.trim();
    if (text.length < 4 || text.length > 1000) {
      setError(t("pc_qa_ask_required"));
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await askProjectQuestion(projectId, text);
      setItems((prev) => [
        {
          id: result.id,
          question: text,
          status: "pending",
          answer: null,
          askedAt: result.createdAt,
          answeredAt: null,
          mine: true,
          nonSubstantiveAttestation: false,
        },
        ...prev,
      ]);
      setAskText("");
      setNotice(t("pc_qa_ask_ok"));
    } catch (err) {
      setError((err as Error).message || t("pc_err_generic"));
    } finally {
      setBusy(false);
    }
  };

  const onAnswered = (questionId: number, answer: string, answeredAt: number) => {
    setItems((prev) => prev.map((item) => (
      item.id === questionId
        ? { ...item, status: "answered" as const, answer, answeredAt, nonSubstantiveAttestation: true }
        : item
    )));
    setNotice(t("pc_qa_answer_ok"));
  };

  return (
    <section id="qa" className="rounded-2xl border border-secondary-200 bg-white p-5">
      <h2 className="text-base font-extrabold text-secondary-900">{t("pc_qa_title")}</h2>
      <p className="mt-1 text-xs leading-5 text-secondary-500">{t("pc_qa_hint")}</p>

      {items.length === 0 ? (
        <p className="mt-4 text-sm text-secondary-400">{t("pc_qa_empty")}</p>
      ) : (
        <div className="mt-4 grid gap-3">
          {items.map((question) => (
            <article key={question.id} className="rounded-xl border border-secondary-200 p-3">
              <QuestionMeta question={question} />
              <p className="mt-2 whitespace-pre-line text-sm text-secondary-800">{question.question}</p>
              {question.status === "answered" && question.answer && (
                <div className="mt-3 rounded-lg bg-teal-50 px-3 py-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-teal-700">
                    {t("pc_qa_buyer_answer")}
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-teal-900">{question.answer}</p>
                </div>
              )}
              {mode === "buyer" && question.status === "pending" && canInteract && (
                <AnswerForm questionId={question.id} onAnswered={onAnswered} />
              )}
            </article>
          ))}
        </div>
      )}

      {mode === "supplier" && canAsk && (
        <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/50 p-3">
          <label className="grid gap-1 text-xs font-semibold text-secondary-700">
            {t("pc_qa_ask_label")}
            <textarea
              value={askText}
              onChange={(event) => setAskText(event.target.value)}
              rows={3}
              maxLength={1000}
              disabled={busy}
              placeholder={t("pc_qa_ask_ph")}
              className="rounded-lg border border-teal-300 bg-white px-3 py-2 text-sm font-normal"
            />
          </label>
          <button
            type="button"
            onClick={() => void ask()}
            disabled={busy}
            className="mt-2 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            {t("pc_qa_ask_submit")}
          </button>
        </div>
      )}

      {mode !== "public" && (mode === "supplier" ? !canAsk : !canInteract)
        && (mode === "supplier" || items.some((q) => q.status === "pending")) && (
        <p className="mt-3 text-xs font-semibold text-amber-700">{t("pc_qa_closed")}</p>
      )}
      {notice && <p className="mt-3 text-xs font-semibold text-teal-700">{notice}</p>}
      {error && <p className="mt-3 text-xs font-semibold text-red-600">{error}</p>}
    </section>
  );
}
