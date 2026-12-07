/**
 * 供应商 / 采购方「营业执照」共享
 *
 * @module lib/services/license-sharing
 * @description 单账号、单公司主体下的最小共享：两个身份只共用营业执照这一个文件，
 *              资料字段与审核结论互不关联。这里提供：
 *              - 同一账号已上传执照的读取（供应商侧 / 采购方侧）；
 *              - 文件归属校验与 sha256 指纹（缺列时懒计算并回填 supplier）；
 *              - 同主体判定（注册号优先，缺失时退回归一公司名）。
 *
 *              复用只发生在保存时：把对方的文件名/hash 填过来，之后各自独立，
 *              任何一方换照都不会改另一方的引用。
 */
import { createHash } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { getLicenseFile, licenseFilenameFromUrl, LICENSE_URL_PREFIX } from "./file-upload";
import { normalizeRegistrationId } from "@/shared/constants/registration-id";

export interface SupplierLicenseInfo {
  supplierId: number;
  company: string;
  creditCode: string | null;
  filename: string;
  url: string;
  hash: string | null;
  verifyStatus: string | null;
}

export interface BuyerLicenseInfo {
  buyerId: number;
  orgName: string;
  regNo: string | null;
  filename: string;
  url: string;
  hash: string | null;
}

/** 文件 URL（与 /api/user/enterprise/license/[filename] 通道一致） */
export function licenseUrlOf(filename: string): string {
  return `${LICENSE_URL_PREFIX}/${filename}`;
}

/** 归一公司名：NFKC、小写、去掉空白/标点/符号，只留中英文数字 */
export function normalizeOrgName(name: string | null | undefined): string {
  return String(name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

/**
 * 同主体判定：双方都有注册号时必须一致（名称相同也不算）；
 * 只有一方有注册号（或都没有）时，退回归一公司名比较；都为空判否。
 */
export function sameEntity(
  a: { name?: string | null; regNo?: string | null },
  b: { name?: string | null; regNo?: string | null },
): boolean {
  const regA = a.regNo ? normalizeRegistrationId(a.regNo) : "";
  const regB = b.regNo ? normalizeRegistrationId(b.regNo) : "";
  if (regA && regB) return regA === regB;
  const nameA = normalizeOrgName(a.name);
  const nameB = normalizeOrgName(b.name);
  return Boolean(nameA && nameB && nameA === nameB);
}

/** 执照文件名必须属于当前账号（license_<uid>_ 前缀），防止引用他人文件 */
export function licenseBelongsToUser(filename: string, userId: number): boolean {
  return filename.startsWith(`license_${userId}_`);
}

/** 读字节算 sha256；文件不存在返回 null */
export async function sha256OfLicenseFile(filename: string): Promise<string | null> {
  const file = await getLicenseFile(filename);
  if (!file) return null;
  return createHash("sha256").update(file.buffer).digest("hex");
}

/** 当前账号绑定的供应商已上传执照（无绑定/无执照返回 null）；hash 缺失时懒计算并回填 */
export async function supplierLicenseOfUser(pool: Pool, userId: number): Promise<SupplierLicenseInfo | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT s.id, s.company, s.credit_code, s.license_url, s.license_file_hash, s.verify_status
       FROM users u JOIN supplier s ON s.id = u.supplier_id
      WHERE u.id = ? LIMIT 1`,
    [userId],
  );
  const row = rows[0] as
    | { id: number; company: string; credit_code: string | null; license_url: string | null; license_file_hash: string | null; verify_status: string | null }
    | undefined;
  if (!row?.license_url) return null;
  const filename = licenseFilenameFromUrl(String(row.license_url));
  if (!filename) return null;

  let hash = row.license_file_hash ? String(row.license_file_hash) : null;
  if (!hash) {
    hash = await sha256OfLicenseFile(filename);
    if (hash) {
      await pool
        .query("UPDATE supplier SET license_file_hash = ? WHERE id = ? AND (license_file_hash IS NULL OR license_file_hash = '')", [hash, row.id])
        .catch(() => undefined);
    }
  }
  return {
    supplierId: Number(row.id),
    company: String(row.company ?? ""),
    creditCode: row.credit_code ? String(row.credit_code) : null,
    filename,
    url: licenseUrlOf(filename),
    hash,
    verifyStatus: row.verify_status ? String(row.verify_status) : null,
  };
}

/** 当前账号的采购方主体已上传执照（无主体/无执照返回 null）；hash 缺失时懒计算 */
export async function buyerLicenseOfUser(pool: Pool, userId: number): Promise<BuyerLicenseInfo | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, org_name, reg_no, license_file_key, license_file_hash
       FROM procurement_buyers WHERE user_id = ? LIMIT 1`,
    [userId],
  );
  const row = rows[0] as
    | { id: number; org_name: string; reg_no: string | null; license_file_key: string | null; license_file_hash: string | null }
    | undefined;
  if (!row?.license_file_key) return null;

  const filename = String(row.license_file_key);
  let hash = row.license_file_hash ? String(row.license_file_hash) : null;
  if (!hash) {
    hash = await sha256OfLicenseFile(filename);
    if (hash) {
      await pool
        .query("UPDATE procurement_buyers SET license_file_hash = ? WHERE id = ? AND (license_file_hash IS NULL OR license_file_hash = '')", [hash, row.id])
        .catch(() => undefined);
    }
  }
  return {
    buyerId: Number(row.id),
    orgName: String(row.org_name ?? ""),
    regNo: row.reg_no ? String(row.reg_no) : null,
    filename,
    url: licenseUrlOf(filename),
    hash,
  };
}
