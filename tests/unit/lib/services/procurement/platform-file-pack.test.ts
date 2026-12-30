import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  buildFilePackZip,
  buildGeneratedPlatformDocs,
  buildRequirementSpecTemplate,
  filePackDataOf,
} from "@/lib/services/procurement/platform-file-pack";
import {
  GENERATED_BID_FORMAT_KIND,
  GENERATED_PROCUREMENT_FILE_KIND,
} from "@/shared/constants/procurement-attachments";

const project = {
  reference: "OSPR-2026-000007",
  title_zh: "光伏组件采购",
  background: "用于园区供电",
  usage_env: "室外屋顶，高温高湿",
  other_notes: null,
  internal_project_no: "PV-001",
  purpose: "real",
  object_types: "goods",
  method: "rfq",
  primary_ugt_code: "UGT-150302",
  budget_amount: "750000.00",
  budget_currency: "CNY",
  budget_public: 0,
  max_price_amount: "720000.00",
  funding_source: "self_funded",
  delivery_country: "中国",
  quote_deadline_at: 1802707199,
  supplier_type: "manufacturer_or_agent",
  contact_disclosure: "org_only",
  compliance: { flags: [], note: "" },
};

function data() {
  return filePackDataOf({
    project,
    buyerOrgName: "测试采购方",
    qaDeadlineAt: 1802102399,
    versionNo: 1,
    attachments: [
      { kind: "purchase_list", filename: "采购清单.pdf" },
      { kind: "requirement", filename: "采购文件.pdf" },
    ],
  });
}

describe("采购文件包生成", () => {
  it("生成平台规则版与响应格式两份 Word，可被 JSZip 正常打开", async () => {
    const docs = await buildGeneratedPlatformDocs(data());
    expect(docs.map((d) => d.kind)).toEqual([GENERATED_PROCUREMENT_FILE_KIND, GENERATED_BID_FORMAT_KIND]);
    expect(docs.map((d) => d.filename)).toEqual([
      "01_采购文件主体（平台规则版）.docx",
      "02_投标文件格式与声明模板.docx",
    ]);
    for (const doc of docs) {
      expect(doc.buffer.subarray(0, 2).toString("utf8")).toBe("PK");
      const zip = await JSZip.loadAsync(doc.buffer);
      const xml = await zip.file("word/document.xml")!.async("string");
      expect(xml).toContain("光伏组件采购");
    }
  });

  it("需求说明书模板包含采购方字段和填写提示", async () => {
    const buffer = await buildRequirementSpecTemplate(data());
    const zip = await JSZip.loadAsync(buffer);
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("采购需求说明书 / 技术规格书（模板）");
    expect(xml).toContain("用于园区供电");
    expect(xml).toContain("采购需求说明书");
    expect(xml).toContain("常用招投标术语提示");
    expect(xml).toContain("标包与分包");
  });

  it("打包 ZIP 含平台文件、采购方附件和文件清单", async () => {
    const docs = await buildGeneratedPlatformDocs(data());
    const zipBuffer = await buildFilePackZip({
      docs,
      attachments: [{
        kind: "purchase_list",
        filename: "采购清单.pdf",
        contentType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 sample"),
      }],
      reference: project.reference,
      versionNo: 1,
      title: project.title_zh,
      generatedAt: 1798596056,
    });
    const zip = await JSZip.loadAsync(zipBuffer);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining([
      "00_文件清单.txt",
      "01_采购文件主体（平台规则版）.docx",
      "02_投标文件格式与声明模板.docx",
      "采购清单.pdf",
    ]));
    const manifest = await zip.file("00_文件清单.txt")!.async("string");
    expect(manifest).toContain(project.reference);
  });
});
