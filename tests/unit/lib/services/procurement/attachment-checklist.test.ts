import { describe, expect, it } from "vitest";
import { SERVER_BUNDLES, SUPPORTED_LOCALE_CODES } from "@/core/i18n/bundles";
import { buildAttachmentChecklistDocx } from "@/lib/services/procurement/attachment-checklist-docx";
import {
  PROCUREMENT_ATTACHMENT_CHECKLIST,
  PROCUREMENT_BIDDING_GLOSSARY,
} from "@/shared/constants/procurement-attachment-checklist";

describe("采购文件附件编写提醒", () => {
  it("页面提示与 Word 共用 8 项清单，且 7 种语言文案齐全", () => {
    expect(PROCUREMENT_ATTACHMENT_CHECKLIST).toHaveLength(8);
    expect(new Set(PROCUREMENT_ATTACHMENT_CHECKLIST.map((item) => item.id)).size).toBe(8);
    expect(PROCUREMENT_BIDDING_GLOSSARY).toHaveLength(10);
    expect(new Set(PROCUREMENT_BIDDING_GLOSSARY.map((item) => item.id)).size).toBe(10);

    for (const locale of SUPPORTED_LOCALE_CODES) {
      const dictionary = SERVER_BUNDLES[locale].translation;
      for (const item of PROCUREMENT_ATTACHMENT_CHECKLIST) {
        expect(dictionary[item.titleKey], `${locale}: ${item.titleKey}`).toBeTruthy();
        expect(dictionary[item.detailKey], `${locale}: ${item.detailKey}`).toBeTruthy();
      }
      for (const item of PROCUREMENT_BIDDING_GLOSSARY) {
        expect(dictionary[item.titleKey], `${locale}: ${item.titleKey}`).toBeTruthy();
        expect(dictionary[item.descKey], `${locale}: ${item.descKey}`).toBeTruthy();
      }
      expect(dictionary.pc_attach_checklist_title, `${locale}: title`).toBeTruthy();
      expect(dictionary.pc_attach_checklist_intro, `${locale}: intro`).toBeTruthy();
      expect(dictionary.pc_attach_checklist_terms_title, `${locale}: glossary title`).toBeTruthy();
      expect(dictionary.pc_attach_checklist_terms_intro, `${locale}: glossary intro`).toBeTruthy();
      expect(dictionary.pc_attach_checklist_doc_title, `${locale}: doc title`).toBeTruthy();
      expect(dictionary.pc_attach_checklist_download, `${locale}: download`).toBeTruthy();
      expect(dictionary.pc_attach_checklist_footer, `${locale}: footer`).toBeTruthy();
    }
  });

  it("可生成中文 Word 下载文件", async () => {
    const buffer = await buildAttachmentChecklistDocx("zh");
    expect(buffer.subarray(0, 2).toString("utf8")).toBe("PK");
    expect(buffer.length).toBeGreaterThan(5000);
  });
});
