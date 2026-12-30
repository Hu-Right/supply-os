"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { ProcurementWizard } from "@/partner/features/procurement-demand/ProcurementWizard";
import type { BoardSummary } from "@/partner/lib/types";

interface Props {
  boards: BoardSummary[];
  board: BoardSummary;
  editId?: number;
}

/**
 * 子站国家行业代理发布页：主站 RFQ 发布向导原样复用。
 * 与主站唯一的业务差异是代理身份与已批准的板块，国家/地区由板块预填并锁定。
 */
export default function NewNeedClient({ boards, board, editId }: Props) {
  const router = useRouter();
  const editing = Boolean(editId);

  return (
    <>
      <div className="page-head">
        <div>
          <Link className="back-link" href="/partner/needs"><ArrowLeft size={15} /> 采购需求</Link>
          <h1>{editing ? "继续填写采购需求" : "发布采购需求"}</h1>
          <p className="sub">
            与主站采购方同一套 RFQ 采购公告发布表单：单页填报、自动保存、采购文件包下载、附件上传与提交确认全部一致。
          </p>
        </div>
      </div>

      <div className="card" style={{ padding: 18, marginBottom: 16 }}>
        <div className="small muted" style={{ marginBottom: 10 }}>发布板块</div>
        {editing || boards.length === 1 ? (
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="pill pill-published"><Lock size={11} /> {board.name}</span>
            <span className="small muted">
              国家 / 地区由该板块预填并锁定：{board.countryName}（{board.countryCode}）
            </span>
          </div>
        ) : (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {boards.map((b) => (
              <Link
                key={b.id}
                href={`/partner/needs/new?board=${encodeURIComponent(b.id)}`}
                className={b.id === board.id ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
              >
                {b.name}
              </Link>
            ))}
          </div>
        )}
      </div>

      <ProcurementWizard
        key={board.id}
        editId={editId}
        board={{
          id: board.id,
          name: board.name,
          countryCode: board.countryCode,
          countryName: board.countryName,
          industryCode: board.industryCode || undefined,
        }}
        onSubmitted={(projectId) => {
          router.push(projectId ? `/partner/needs/${projectId}` : "/partner/needs");
        }}
      />
    </>
  );
}
