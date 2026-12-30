import { redirect } from "next/navigation";
import { getSessionAccount } from "@/partner/server/auth";
import { getBoardsForAccount, listDemandsForAccount } from "@/partner/server/queries";
import NewNeedClient from "./NewNeedClient";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";

interface Search {
  edit?: string | string[];
  board?: string | string[];
}

function one(v: string | string[] | undefined): string {
  return typeof v === "string" ? v : "";
}

/**
 * 国家行业代理发布采购需求：使用从主站原样复制到子站的完整 RFQ 向导。
 * 这里只负责鉴权、读取代理板块与可编辑草稿；字段、步骤、校验、提交沿用同一套代码。
 */
export default async function NewNeedPage({ searchParams }: { searchParams: Promise<Search> }) {
  const account = await getSessionAccount();
  if (!account) redirect("/partner/login?next=/partner/needs/new");

  const sp = await searchParams;
  const boards = await getBoardsForAccount(account.id);
  const rawEdit = one(sp.edit);
  const editId = /^\d+$/.test(rawEdit) ? Number(rawEdit) : undefined;

  let editBoardId = "";
  if (editId) {
    const editable = (await listDemandsForAccount(account.id)).find(
      (d) => d.id === editId && (d.status === "draft" || d.status === "need_info"),
    );
    if (!editable) redirect("/partner/needs");
    editBoardId = editable.boardId;
  }

  if (boards.length === 0) {
    return (
      <div className="empty-state">
        <div className="empty-ic"><ShieldCheck size={26} /></div>
        <h3>当前账号没有可发布的板块</h3>
        <p>国家行业代理申请通过审核后才能发布采购需求。</p>
        <div style={{ marginTop: 16 }}>
          <Link className="btn btn-primary" href="/partner/applications">查看我的申请</Link>
        </div>
      </div>
    );
  }

  const wantedBoard = one(sp.board);
  const selected = editId
    ? boards.find((b) => b.id === editBoardId)
    : boards.find((b) => b.id === wantedBoard) || boards[0];
  if (!selected) redirect("/partner/needs");

  return <NewNeedClient boards={boards} board={selected} editId={editId} />;
}
