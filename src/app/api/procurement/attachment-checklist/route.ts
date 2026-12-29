/**
 * 附件编写提醒 Word 下载。
 *
 * 与页面弹层共用同一份清单结构和本地化文案。
 */
import type { NextRequest } from "next/server";
import { SUPPORTED_LOCALE_CODES } from "@/core/i18n/bundles";
import type { Locale } from "@/core/i18n/types";
import { buildAttachmentChecklistDocx } from "@/lib/services/procurement/attachment-checklist-docx";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  const requested = request.nextUrl.searchParams.get("locale") ?? "zh";
  const locale = (SUPPORTED_LOCALE_CODES as readonly string[]).includes(requested)
    ? (requested as Locale)
    : "zh";
  const buffer = await buildAttachmentChecklistDocx(locale);
  const filename = `procurement-attachment-checklist-${locale}.docx`;
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": DOCX_MIME,
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(buffer.length),
      "Cache-Control": "public, max-age=3600",
    },
  });
}
