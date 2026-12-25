/**
 * 投标指南服务（门户只读侧）
 *
 * @description 钉三件事：
 *              ① 文件名白名单 —— 只认 `guide_<id>_<ts>.<pdf|doc|docx>`，
 *                 挡住路径穿越与任意文件下载；
 *              ② 角色归一 —— 库里 role 是 tinyint，未知值必须落到「其他」而不是崩；
 *              ③ 降级口径 —— 库抛错返回 null（页面显示「暂时不可用」），
 *                 而不是空数组（那等于告诉用户「没有指南」）。
 */
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { isGuideFilename, listPublishedGuides, getGuideFile, GUIDE_ROLE_LABELS } from "@/lib/services/guides";

/** 最小 pool 桩：只实现 query */
function stubPool(rows: unknown[] | (() => never)): Pool {
  return {
    query: vi.fn(async () => {
      if (typeof rows === "function") rows();
      return [rows, []];
    }),
  } as unknown as Pool;
}

describe("指南文件名白名单", () => {
  it("接受后台生成的三类扩展名", () => {
    expect(isGuideFilename("guide_12_1765000000000.pdf")).toBe(true);
    expect(isGuideFilename("guide_1_1.doc")).toBe(true);
    expect(isGuideFilename("guide_99_1765000000000.docx")).toBe(true);
    expect(isGuideFilename("guide_99_1765000000000.zip")).toBe(true);
    expect(isGuideFilename("guide_99_1765000000000.rar")).toBe(true);
    expect(isGuideFilename("guide_99_1765000000000.7z")).toBe(true);
  });

  it("拒绝路径穿越、其他扩展名与伪造前缀", () => {
    expect(isGuideFilename("../../etc/passwd")).toBe(false);
    expect(isGuideFilename("guide_1_1.exe")).toBe(false);
    expect(isGuideFilename("invoice_1_1.pdf")).toBe(false);
    expect(isGuideFilename("guide_x_1.pdf")).toBe(false);
    expect(isGuideFilename("")).toBe(false);
  });
});

describe("已发布指南列表", () => {
  it("只映射已发布行，未知 role 归一为「其他」", async () => {
    const pool = stubPool([
      {
        id: 7,
        name: "UNGM",
        role: 3,
        url: "https://www.ungm.org",
        guide_title: "UNGM 注册与投标指南",
        guide_file: "guide_7_1765000000000.pdf",
        guide_size: 1024,
        verified_at: "2026-12-05",
        remark: null,
      },
      {
        id: 8,
        name: "Find a Tender",
        role: 99,
        url: "",
        guide_title: null,
        guide_file: null,
        guide_size: 0,
        verified_at: null,
        remark: "英国公共采购",
      },
    ]);
    const rows = await listPublishedGuides(pool);
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(2);
    expect(rows![0].roleLabel).toBe(GUIDE_ROLE_LABELS[3]);
    expect(rows![0].hasFile).toBe(true);
    expect(rows![1].roleLabel).toBe(GUIDE_ROLE_LABELS[5]);
    expect(rows![1].hasFile).toBe(false);
    expect(rows![1].verifiedAt).toBeNull();
  });

  it("库抛错时返回 null（页面降级），不是空数组", async () => {
    const pool = stubPool(() => {
      throw new Error("db down");
    });
    await expect(listPublishedGuides(pool)).resolves.toBeNull();
  });
});

describe("指南文件读取", () => {
  it("按扩展名补 Content-Type 并回传展示名", async () => {
    const pool = stubPool([
      {
        guide_file: "guide_7_1765000000000.pdf",
        guide_title: "UNGM 注册与投标指南",
        name: "UNGM",
        content: Buffer.from("%PDF-1.4"),
        content_type: null,
      },
    ]);
    const file = await getGuideFile(7, pool);
    expect(file).not.toBeNull();
    expect(file!.contentType).toBe("application/pdf");
    expect(file!.downloadName).toBe("UNGM 注册与投标指南");
    expect(file!.buffer.length).toBeGreaterThan(0);
  });

  it("ZIP指南原样返回字节并使用application/zip", async () => {
    const zipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02, 0x03]);
    const pool = stubPool([
      {
        guide_file: "guide_7_1765000000000.zip",
        guide_title: "UNGM 操作指南压缩包.zip",
        name: "UNGM",
        content: zipBytes,
        content_type: "application/zip",
      },
    ]);
    const file = await getGuideFile(7, pool);
    expect(file).not.toBeNull();
    expect(file!.contentType).toBe("application/zip");
    expect(file!.downloadName).toBe("UNGM 操作指南压缩包.zip");
    expect(file!.buffer.equals(zipBytes)).toBe(true);
  });

  it("没有记录时返回 null", async () => {
    const pool = stubPool([]);
    await expect(getGuideFile(1, pool)).resolves.toBeNull();
  });

  it("库里的文件名不合白名单时拒绝返回（防脏数据变成任意文件下载）", async () => {
    const pool = stubPool([
      {
        guide_file: "../../etc/passwd",
        guide_title: "x",
        name: "x",
        content: Buffer.from("x"),
        content_type: "text/plain",
      },
    ]);
    await expect(getGuideFile(1, pool)).resolves.toBeNull();
  });
});
