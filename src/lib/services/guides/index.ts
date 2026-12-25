/**
 * 投标指南（门户只读）
 *
 * @module lib/services/guides
 * @description 数据源是后台维护的 `bidding_guide` 表（后台 intelligence-daily 写入，
 *              门户只读 `status=1` 的行）。一行 = 一个投标网站 + 一份操作指南文件，
 *              文件字节在 `upload_files`（不入磁盘目录，避免重部署蒸发）。
 *
 *              降级口径：库不可用/超时返回 `null`，页面按「列表暂不可用」处理，
 *              不渲染空列表冒充「没有指南」。
 */
import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db/pool";

/** 投放超时：到点降级，避免库慢时把页面拖死 */
const QUERY_TIMEOUT_MS = 5_000;

/** 网站角色：与后台 guide/service.ts 的 GUIDE_ROLES 同值域 */
export const GUIDE_ROLE_LABELS: Record<number, string> = {
  1: "发布站",
  2: "注册站",
  3: "投标站",
  4: "结果站",
  5: "其他",
};

export interface GuideEntry {
  id: number;
  name: string;
  role: number;
  roleLabel: string;
  url: string;
  guideTitle: string | null;
  hasFile: boolean;
  fileSize: number;
  /** 单篇售价（分）；0=免费 */
  priceCents: number;
  /** 币种 ISO 4217 */
  currency: string;
  verifiedAt: string | null;
  remark: string | null;
}

/** 与后台 `guide_<id>_<ts>.<ext>` 命名一致；压缩包原样下载，不自动解压 */
const GUIDE_FILENAME_RE = /^guide_\d+_\d+\.(pdf|doc|docx|zip|rar|7z)$/;

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
};

function roleOf(raw: unknown): number {
  const n = Number(raw);
  return n in GUIDE_ROLE_LABELS ? n : 5;
}

function timeout<T>(ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(fallback), ms));
}

/** 已发布的指南（按 sort_no 升序）；库不可用返回 null */
export async function listPublishedGuides(pool?: Pool): Promise<GuideEntry[] | null> {
  try {
    const rows = await Promise.race([
      (async () => {
        const [result] = await (pool ?? getPool()).query<RowDataPacket[]>(
          `SELECT id, name, role, url, guide_title, guide_file, guide_size, price_cents, currency, verified_at, remark
             FROM bidding_guide
            WHERE status = 1
            ORDER BY sort_no ASC, id DESC
            LIMIT 200`,
        );
        return result;
      })(),
      timeout<null>(QUERY_TIMEOUT_MS, null),
    ]);
    if (!rows) return null;
    return rows.map((r) => {
      const role = roleOf(r.role);
      return {
        id: Number(r.id),
        name: String(r.name ?? ""),
        role,
        roleLabel: GUIDE_ROLE_LABELS[role],
        url: String(r.url ?? ""),
        guideTitle: r.guide_title == null ? null : String(r.guide_title),
        hasFile: typeof r.guide_file === "string" && GUIDE_FILENAME_RE.test(r.guide_file),
        fileSize: Number(r.guide_size ?? 0),
        priceCents: Number(r.price_cents ?? 0),
        currency: String(r.currency ?? "CNY"),
        verifiedAt: r.verified_at ? String(r.verified_at).slice(0, 10) : null,
        remark: r.remark == null ? null : String(r.remark),
      };
    });
  } catch (err) {
    console.error("[guides] 列表读取失败，页面降级:", (err as Error).message);
    return null;
  }
}

export interface GuideFile {
  buffer: Buffer;
  contentType: string;
  /** 存库文件名（ASCII，安全） */
  filename: string;
  /** 展示用下载名（可能含中文） */
  downloadName: string;
  /** 单篇售价（分）；0=免费 */
  priceCents: number;
}

/**
 * 取已发布指南的文件字节。
 *
 * 只认 `status=1`：草稿行的文件不允许被下载，否则后台改稿期间门户会放出半成品。
 */
export async function getGuideFile(id: number, pool?: Pool): Promise<GuideFile | null> {
  const [rows] = await (pool ?? getPool()).query<RowDataPacket[]>(
    `SELECT g.guide_file, g.guide_title, g.name, g.price_cents, u.content, u.content_type
       FROM bidding_guide g
       JOIN upload_files u ON u.filename = g.guide_file
      WHERE g.id = ? AND g.status = 1 AND g.guide_file IS NOT NULL
      LIMIT 1`,
    [id],
  );
  if (rows.length === 0) return null;
  const r = rows[0];
  const filename = String(r.guide_file ?? "");
  if (!GUIDE_FILENAME_RE.test(filename)) return null;
  const ext = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
  return {
    buffer: Buffer.from(r.content as Buffer),
    contentType: String(r.content_type ?? CONTENT_TYPES[ext] ?? "application/octet-stream"),
    filename,
    downloadName: String(r.guide_title || r.name || filename),
    priceCents: Number(r.price_cents ?? 0),
  };
}

/** 供单测/诊断：判断文件名是否合法 */
export function isGuideFilename(name: string): boolean {
  return GUIDE_FILENAME_RE.test(name);
}
