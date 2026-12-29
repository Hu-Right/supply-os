/**
 * 采购文件附件编写提示清单（Word 下载）。
 *
 * 与页面提示共用 PROCUREMENT_ATTACHMENT_CHECKLIST、PROCUREMENT_BIDDING_GLOSSARY 和 i18n 文案，
 * 避免两处清单漂移。
 */
import {
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import type { Locale } from "@/core/i18n/types";
import { SERVER_BUNDLES } from "@/core/i18n/bundles";
import {
  PROCUREMENT_ATTACHMENT_CHECKLIST,
  PROCUREMENT_BIDDING_GLOSSARY,
} from "@/shared/constants/procurement-attachment-checklist";

const FONT = { ascii: "Arial", eastAsia: "Microsoft YaHei", hAnsi: "Arial" };
const TITLE_COLOR = "1F3864";
const BODY_COLOR = "333333";
const MUTED_COLOR = "666666";

function translator(locale: Locale): (key: string) => string {
  const bundle = SERVER_BUNDLES[locale]?.translation ?? {};
  const fallback = SERVER_BUNDLES.zh.translation;
  return (key) => bundle[key] ?? fallback[key] ?? key;
}

export async function buildAttachmentChecklistDocx(locale: Locale): Promise<Buffer> {
  const t = translator(locale);
  const body: Paragraph[] = [
    new Paragraph({
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: t("pc_attach_checklist_doc_title"),
          font: FONT,
          size: 34,
          bold: true,
          color: TITLE_COLOR,
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 220, line: 320 },
      children: [
        new TextRun({
          text: t("pc_attach_checklist_intro"),
          font: FONT,
          size: 21,
          color: MUTED_COLOR,
        }),
      ],
    }),
  ];

  PROCUREMENT_ATTACHMENT_CHECKLIST.forEach((item, index) => {
    body.push(new Paragraph({
      spacing: { after: 140, line: 330 },
      indent: { left: 420, hanging: 420 },
      children: [
        new TextRun({ text: "□  ", font: FONT, size: 24, color: "2E74B5" }),
        new TextRun({
          text: `${index + 1}. ${t(item.titleKey)}`,
          font: FONT,
          size: 22,
          bold: true,
          color: BODY_COLOR,
        }),
        new TextRun({
          text: `  —  ${t(item.detailKey)}`,
          font: FONT,
          size: 21,
          color: BODY_COLOR,
        }),
      ],
    }));
  });

  body.push(new Paragraph({
    spacing: { before: 360, after: 60 },
    children: [
      new TextRun({
        text: t("pc_attach_checklist_terms_title"),
        font: FONT,
        size: 26,
        bold: true,
        color: TITLE_COLOR,
      }),
    ],
  }));
  body.push(new Paragraph({
    spacing: { after: 160, line: 320 },
    children: [
      new TextRun({
        text: t("pc_attach_checklist_terms_intro"),
        font: FONT,
        size: 20,
        color: MUTED_COLOR,
      }),
    ],
  }));
  PROCUREMENT_BIDDING_GLOSSARY.forEach((item, index) => {
    body.push(new Paragraph({
      spacing: { before: index === 0 ? 40 : 140, after: 20 },
      children: [
        new TextRun({
          text: `${index + 1}. ${t(item.titleKey)}`,
          font: FONT,
          size: 22,
          bold: true,
          color: BODY_COLOR,
        }),
      ],
    }));
    body.push(new Paragraph({
      spacing: { after: 70, line: 320 },
      indent: { left: 260 },
      children: [
        new TextRun({
          text: t(item.descKey),
          font: FONT,
          size: 20,
          color: BODY_COLOR,
        }),
      ],
    }));
  });

  body.push(new Paragraph({
    spacing: { before: 240 },
    border: {
      top: { style: BorderStyle.SINGLE, size: 6, space: 12, color: "D9D9D9" },
    },
    children: [
      new TextRun({
        text: t("pc_attach_checklist_footer"),
        font: FONT,
        size: 18,
        color: MUTED_COLOR,
      }),
    ],
  }));

  const doc = new Document({
    creator: "Supply OS",
    title: t("pc_attach_checklist_doc_title"),
    description: t("pc_attach_checklist_intro"),
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 21, color: BODY_COLOR },
          paragraph: { spacing: { after: 120, line: 320 } },
        },
      },
    },
    sections: [{
      properties: {
        page: {
          margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
        },
      },
      children: body,
    }],
  });

  return Packer.toBuffer(doc);
}
