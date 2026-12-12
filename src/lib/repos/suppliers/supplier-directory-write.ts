/**
 * 供应商目录的写库实现（企业行新建 / 更新 / 执照 URL）
 *
 * @module lib/repos/suppliers/supplier-directory-write
 * @description 从 supplier-directory.repo.ts 拆出：列白名单过滤与 INSERT/UPDATE。
 *              仓储类保持对外方法不变，仅把实现委托到这里。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import {
  EDITABLE_COLUMNS,
  INTERNAL_WRITE_COLUMNS,
  TYPED_NULLABLE_COLS,
} from "./supplier-directory-columns";
import { composeRegionCode } from "../../services/region-code";

/**
 * 表单可能仍按省/市/区县三段提交；落库只有一列 region_code（最深已知层级）。
 * 显式给了 region_code 就尊重；否则由三段拼一个码。识别不了则 region_code 为 NULL。
 */
function withRegionCode(input: Record<string, unknown>): Record<string, unknown> {
  const has = input.region_code !== undefined && input.region_code !== null && input.region_code !== "";
  if (has) return input;
  if (!("province" in input) && !("city" in input) && !("district_code" in input)) return input;
  const code = composeRegionCode(
    input.province as string | null,
    input.city as string | null,
    input.district_code as string | null,
  );
  return { ...input, region_code: code };
}

/**
 * 过滤输入到白名单列（忽略未知键；未提供/显式 null→null，空串保留 ''）。
 * ★ 空串不得塌成 null：supplier.email / website 是 NOT NULL DEFAULT ''，
 *   而表单里是选填；STRICT_TRANS_TABLES 下向 NOT NULL 列绑定 NULL 会直接 1048。
 */
export function pickEditable(input: Record<string, unknown>): Record<string, unknown> {
  const source = withRegionCode(input);
  const out: Record<string, unknown> = {};
  for (const col of [...EDITABLE_COLUMNS, ...INTERNAL_WRITE_COLUMNS]) {
    if (!(col in source)) continue;
    const v = source[col];
    if (v === undefined || v === null) {
      out[col] = null;
      continue;
    }
    const s = String(v);
    // established_at(DATE)/registered_capital(DECIMAL) 为强类型可空列：空串落 NULL
    out[col] = s === "" && TYPED_NULLABLE_COLS.has(col) ? null : s;
  }
  return out;
}

/** 新建企业行，返回自增 id；addtime 记当前 epoch 秒 */
export async function insertEnterpriseRow(
  pool: Pool,
  input: Record<string, unknown>,
  meta: { verify_status?: string; info_review_status?: string } = {},
): Promise<number> {
  const data = pickEditable(input);
  const cols = Object.keys(data);
  const extraCols: string[] = [];
  const extraVals: unknown[] = [];
  if (meta.verify_status) { extraCols.push("verify_status"); extraVals.push(meta.verify_status); }
  if (meta.info_review_status) { extraCols.push("info_review_status"); extraVals.push(meta.info_review_status); }
  const allCols = [...cols, ...extraCols];
  if (allCols.length === 0) return 0;
  const placeholders = allCols.map(() => "?").join(", ");
  const nowSec = Math.floor(Date.now() / 1000);
  const [result] = await pool.query(
    `INSERT INTO supplier (${allCols.join(", ")}, addtime) VALUES (${placeholders}, ?)`,
    [...cols.map((c) => data[c]), ...extraVals, nowSec],
  );
  return Number((result as RowDataPacket).insertId);
}

/** 更新企业行可编辑列；资料一变，信息审核结论回退 unreviewed */
export async function updateEnterpriseRow(
  pool: Pool,
  id: number,
  input: Record<string, unknown>,
): Promise<void> {
  const data = pickEditable(input);
  const cols = Object.keys(data);
  if (cols.length === 0) return;
  const sets = cols.map((c) => `${c} = ?`).join(", ");
  await pool.query(
    `UPDATE supplier SET ${sets}, info_review_status = 'unreviewed' WHERE id = ?`,
    [...cols.map((c) => data[c]), id],
  );
}

/** 更新营业执照 URL（null 表示移除），返回旧 URL（用于清理旧文件） */
export async function updateLicenseUrlFor(
  pool: Pool,
  supplierId: number,
  licenseUrl: string | null,
): Promise<string | null> {
  const [rows] = await pool.query(
    `SELECT license_url FROM supplier WHERE id = ?`,
    [supplierId],
  );
  const oldUrl = (rows as RowDataPacket[])[0]?.license_url || null;
  await pool.execute(
    `UPDATE supplier SET license_url = ? WHERE id = ?`,
    [licenseUrl, supplierId],
  );
  return oldUrl;
}


