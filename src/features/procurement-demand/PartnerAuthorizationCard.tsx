// i18n-allow-file: 采购主体后台的代理授权运营表单暂以中文展示，后续统一接入多语言词条
"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/core/http";

interface AuthorizationRow {
  id: number;
  partnerAccountId: number;
  partnerName: string;
  partnerOrg: string;
  buyerId: number;
  buyerOrg: string;
  boardId: string | null;
  fileKey: string;
  fileHash: string;
  validFrom: number;
  validUntil: number;
  status: "active" | "expired" | "revoked";
  revokedAt: number | null;
  revokeReason: string | null;
}

interface AuthorizationTarget {
  id: number;
  name: string;
  org: string;
  boards: Array<{ id: string; name: string; countryCode: string }>;
}

function day(epoch: number): string {
  return new Date(epoch * 1000).toISOString().slice(0, 10);
}

export function PartnerAuthorizationCard({ buyerId }: { buyerId: number | null }) {
  const [rows, setRows] = useState<AuthorizationRow[]>([]);
  const [targets, setTargets] = useState<AuthorizationTarget[]>([]);
  const [partnerId, setPartnerId] = useState("");
  const [boardId, setBoardId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [validUntil, setValidUntil] = useState(
    new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const selectedTarget = useMemo(
    () => targets.find((target) => String(target.id) === partnerId) ?? null,
    [partnerId, targets],
  );

  const load = async () => {
    const data = await api<{ authorizations: AuthorizationRow[]; targets: AuthorizationTarget[] }>(
      "/api/procurement/buyer/partner-authorizations",
    );
    setRows(data.authorizations);
    setTargets(data.targets);
  };

  useEffect(() => { void load().catch((err) => setError((err as Error).message)); }, []);

  const submit = async () => {
    if (!buyerId || !partnerId || !file || !validUntil) {
      setError("请选择代理、授权文件和有效期");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const form = new FormData();
      form.append("file", file);
      const uploaded = await api<{ filename: string; fileHash: string }>(
        "/api/procurement/buyer/auth-doc",
        { method: "POST", body: form },
      );
      await api("/api/procurement/buyer/partner-authorizations", {
        method: "POST",
        body: JSON.stringify({
          buyerId,
          partnerAccountId: Number(partnerId),
          boardId: boardId || null,
          fileKey: uploaded.filename,
          fileHash: uploaded.fileHash,
          validUntil: Math.floor(new Date(`${validUntil}T23:59:59`).getTime() / 1000),
        }),
      });
      setMessage("代理授权已生效");
      setFile(null);
      setPartnerId("");
      setBoardId("");
      await load();
    } catch (err) {
      setError((err as Error).message || "授权失败");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (row: AuthorizationRow) => {
    const reason = window.prompt(`撤销对「${row.partnerName || row.partnerOrg}」的授权，请填写原因`, "");
    if (reason === null) return;
    if (reason.trim().length < 4) {
      setError("撤销原因不少于 4 个字");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`/api/procurement/buyer/partner-authorizations/${row.id}`, {
        method: "DELETE",
        body: JSON.stringify({ reason: reason.trim() }),
      });
      await load();
    } catch (err) {
      setError((err as Error).message || "撤销失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-secondary-200 bg-white p-4 shadow-xs">
      <h2 className="text-base font-bold text-secondary-900">第三方代理发布授权</h2>
      <p className="mt-1 text-xs text-secondary-500">
        仅用于“另一个账号代表本采购主体发布”。本账号自己发布不需要在此授权。
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-semibold text-secondary-600">
          被授权代理账号
          <select
            value={partnerId}
            onChange={(event) => { setPartnerId(event.target.value); setBoardId(""); }}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
          >
            <option value="">请选择</option>
            {targets.map((target) => (
              <option key={target.id} value={target.id}>{target.org || target.name}（{target.name}）</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-secondary-600">
          授权板块
          <select
            value={boardId}
            onChange={(event) => setBoardId(event.target.value)}
            disabled={!selectedTarget}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal disabled:bg-secondary-50"
          >
            <option value="">全部已有发布权限的板块</option>
            {(selectedTarget?.boards ?? []).map((board) => (
              <option key={board.id} value={board.id}>{board.countryCode} · {board.name}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-secondary-600">
          授权截止日期
          <input
            type="date"
            value={validUntil}
            min={new Date().toISOString().slice(0, 10)}
            onChange={(event) => setValidUntil(event.target.value)}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
          />
        </label>
        <label className="grid gap-1 text-xs font-semibold text-secondary-600">
          采购主体出具的授权书
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="rounded-lg border border-secondary-300 px-3 py-2 text-sm font-normal"
          />
        </label>
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      {message && <p className="mt-2 text-xs text-teal-700">{message}</p>}
      <button
        type="button"
        disabled={busy || buyerId == null}
        onClick={() => void submit()}
        className="mt-3 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {busy ? "处理中…" : "确认授权"}
      </button>

      {rows.length > 0 && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-secondary-200 text-secondary-500">
              <tr>
                <th className="py-2">代理账号</th>
                <th className="py-2">授权板块</th>
                <th className="py-2">有效期至</th>
                <th className="py-2">状态</th>
                <th className="py-2">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-secondary-100">
              {rows.map((row) => (
                <tr key={row.id} className="text-secondary-700">
                  <td className="py-2">{row.partnerOrg || row.partnerName}</td>
                  <td className="py-2">{row.boardId ?? "全部有效板块"}</td>
                  <td className="py-2">{day(row.validUntil)}</td>
                  <td className="py-2">
                    {row.status === "active" ? "生效中" : row.status === "expired" ? "已过期" : "已撤销"}
                  </td>
                  <td className="py-2">
                    {row.status === "active" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revoke(row)}
                        className="font-semibold text-rose-600 disabled:opacity-50"
                      >
                        撤销
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
