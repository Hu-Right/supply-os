/**
 * 采购主体 → 国家行业代理的书面委托授权。
 *
 * 仅用于「不同账号代发」：采购主体本人账号发布不经过本表。
 * 授权绑定代理账号、采购主体、可限定板块、授权文件和有效期；撤销后立即失效。
 */
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";

export interface PartnerAuthorizationView {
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
  createdAt: number;
}

function viewOf(row: RowDataPacket, now: number): PartnerAuthorizationView {
  const stored = String(row.status ?? "active");
  const validUntil = Number(row.valid_until ?? 0);
  const status = stored === "revoked" ? "revoked" : (validUntil < now ? "expired" : "active");
  return {
    id: Number(row.id),
    partnerAccountId: Number(row.partner_account_id),
    partnerName: String(row.partner_name ?? ""),
    partnerOrg: String(row.partner_org ?? ""),
    buyerId: Number(row.buyer_id),
    buyerOrg: String(row.buyer_org ?? ""),
    boardId: row.board_id == null ? null : String(row.board_id),
    fileKey: String(row.authorization_file_key ?? ""),
    fileHash: String(row.authorization_file_hash ?? ""),
    validFrom: Number(row.valid_from ?? 0),
    validUntil,
    status,
    revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
    revokeReason: row.revoke_reason == null ? null : String(row.revoke_reason),
    createdAt: Number(row.created_at ?? 0),
  };
}

export async function listPartnerAuthorizations(
  db: Pool,
  buyerUserId: number,
  now = Math.floor(Date.now() / 1000),
): Promise<PartnerAuthorizationView[]> {
  const [rows] = await db.query(
    `SELECT z.*, a.name AS partner_name, a.org AS partner_org, b.org_name AS buyer_org
       FROM partner_procurement_authorizations z
       JOIN procurement_buyers b ON b.id = z.buyer_id AND b.user_id = ?
       JOIN partner_accounts a ON a.id = z.partner_account_id
      ORDER BY z.id DESC`,
    [buyerUserId],
  );
  return (rows as RowDataPacket[]).map((row) => viewOf(row, now));
}

export async function createPartnerAuthorization(
  db: Pool,
  input: {
    buyerUserId: number;
    buyerId: number;
    partnerAccountId: number;
    boardId?: string | null;
    fileKey: string;
    fileHash: string;
    validFrom?: number | null;
    validUntil: number;
    at?: number;
  },
): Promise<
  | { ok: true; id: number }
  | { ok: false; reason: "buyer_invalid" | "partner_invalid" | "board_invalid" | "invalid_validity" | "file_invalid" | "exists" | "self_owned" }
> {
  const now = input.at ?? Math.floor(Date.now() / 1000);
  const validFrom = input.validFrom && input.validFrom > 0 ? input.validFrom : now;
  const validUntil = Number(input.validUntil);
  if (!Number.isFinite(validUntil) || validUntil <= now || validUntil <= validFrom || validUntil > now + 10 * 365 * 86400) {
    return { ok: false, reason: "invalid_validity" };
  }
  if (!/^[A-Za-z0-9._-]{1,255}$/.test(input.fileKey) || !/^[a-f0-9]{64}$/i.test(input.fileHash)) {
    return { ok: false, reason: "file_invalid" };
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [buyerRows] = await conn.query(
      "SELECT id, user_id, status FROM procurement_buyers WHERE id = ? AND user_id = ? FOR UPDATE",
      [input.buyerId, input.buyerUserId],
    );
    const buyer = (buyerRows as Array<{ id: number; user_id: number; status: string }>)[0];
    if (!buyer || String(buyer.status) !== "verified") {
      await conn.rollback();
      return { ok: false, reason: "buyer_invalid" };
    }
    const [partnerRows] = await conn.query(
      "SELECT id, main_user_id, status FROM partner_accounts WHERE id = ? FOR UPDATE",
      [input.partnerAccountId],
    );
    const partner = (partnerRows as Array<{ id: number; main_user_id: number; status: string }>)[0];
    if (!partner || String(partner.status) !== "active") {
      await conn.rollback();
      return { ok: false, reason: "partner_invalid" };
    }
    if (Number(partner.main_user_id) === input.buyerUserId) {
      await conn.rollback();
      return { ok: false, reason: "self_owned" };
    }
    if (input.boardId) {
      const [grantRows] = await conn.query(
        "SELECT 1 FROM demand_board_grants WHERE board_id = ? AND account_id = ? AND status = 'active' LIMIT 1",
        [input.boardId, input.partnerAccountId],
      );
      if ((grantRows as RowDataPacket[]).length === 0) {
        await conn.rollback();
        return { ok: false, reason: "board_invalid" };
      }
    }
    const [fileRows] = await conn.query(
      "SELECT 1 FROM upload_files WHERE filename = ? AND uploaded_by = ? LIMIT 1",
      [input.fileKey, input.buyerUserId],
    );
    if ((fileRows as RowDataPacket[]).length === 0) {
      await conn.rollback();
      return { ok: false, reason: "file_invalid" };
    }
    const [dupRows] = await conn.query(
      `SELECT id FROM partner_procurement_authorizations
        WHERE partner_account_id = ? AND buyer_id = ? AND status = 'active' AND valid_until >= ?
          AND (board_id = ? OR (board_id IS NULL AND ? IS NULL))
        LIMIT 1`,
      [input.partnerAccountId, input.buyerId, now, input.boardId ?? null, input.boardId ?? null],
    );
    if ((dupRows as RowDataPacket[]).length > 0) {
      await conn.rollback();
      return { ok: false, reason: "exists" };
    }
    const [ins] = await conn.query<ResultSetHeader>(
      `INSERT INTO partner_procurement_authorizations
         (partner_account_id, buyer_id, board_id, authorization_file_key, authorization_file_hash,
          authorized_by, valid_from, valid_until, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      [
        input.partnerAccountId, input.buyerId, input.boardId ?? null, input.fileKey, input.fileHash,
        input.buyerUserId, validFrom, validUntil, now, now,
      ],
    );
    await conn.commit();
    return { ok: true, id: Number(ins.insertId) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function revokePartnerAuthorization(
  db: Pool,
  input: { id: number; buyerUserId: number; reason: string; at?: number },
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "state_invalid" | "reason_required" }> {
  const reason = input.reason.trim();
  if (reason.length < 4) return { ok: false, reason: "reason_required" };
  const at = input.at ?? Math.floor(Date.now() / 1000);
  const [result] = await db.query<ResultSetHeader>(
    `UPDATE partner_procurement_authorizations z
       JOIN procurement_buyers b ON b.id = z.buyer_id AND b.user_id = ?
        SET z.status = 'revoked', z.revoked_by = ?, z.revoked_at = ?, z.revoke_reason = ?, z.updated_at = ?
      WHERE z.id = ? AND z.status = 'active'`,
    [input.buyerUserId, input.buyerUserId, at, reason, at, input.id],
  );
  if (result.affectedRows === 0) {
    const [rows] = await db.query(
      `SELECT z.id, z.status FROM partner_procurement_authorizations z
         JOIN procurement_buyers b ON b.id = z.buyer_id AND b.user_id = ? WHERE z.id = ? LIMIT 1`,
      [input.buyerUserId, input.id],
    );
    return { ok: false, reason: (rows as RowDataPacket[]).length ? "state_invalid" : "not_found" };
  }
  return { ok: true };
}

/** 采购主体侧可选代理：活跃代理账户及其生效板块授权。 */
export async function listAuthorizationTargets(db: Pool): Promise<Array<{
  id: number; name: string; org: string; boards: Array<{ id: string; name: string; countryCode: string }>;
}>> {
  const [rows] = await db.query(
    `SELECT a.id, a.name, a.org, g.board_id, b.name AS board_name, b.country_code
       FROM partner_accounts a
       JOIN demand_board_grants g ON g.account_id = a.id AND g.status = 'active'
       JOIN demand_boards b ON b.id = g.board_id AND b.status = 'active'
      WHERE a.status = 'active'
      ORDER BY a.id, g.board_id`,
  );
  const map = new Map<number, { id: number; name: string; org: string; boards: Array<{ id: string; name: string; countryCode: string }> }>();
  for (const row of rows as Array<Record<string, unknown>>) {
    const id = Number(row.id);
    const item = map.get(id) ?? { id, name: String(row.name ?? ""), org: String(row.org ?? ""), boards: [] };
    item.boards.push({ id: String(row.board_id), name: String(row.board_name ?? ""), countryCode: String(row.country_code ?? "") });
    map.set(id, item);
  }
  return [...map.values()];
}
