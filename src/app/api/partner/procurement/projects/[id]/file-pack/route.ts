import { NextRequest, NextResponse } from "next/server";
import {
  getWizardAccount,
  getWizardAttachment,
  getWizardProjectDetail,
} from "@/partner/server/procurement-wizard";
import { parseWizardId, unauthenticatedWizard, wizardErrorResponse } from "@/partner/server/wizard-http";
import {
  buildFilePackZip,
  buildGeneratedPlatformDocs,
  buildRequirementSpecTemplate,
  filePackDataOf,
  type FilePackDoc,
} from "@/partner/server/platform-file-pack";
import {
  GENERATED_BID_FORMAT_KIND,
  GENERATED_PROCUREMENT_FILE_KIND,
} from "@/partner/shared/constants/procurement-attachments";

export const runtime = "nodejs";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

interface Ctx {
  params: Promise<{ id: string }>;
}

function download(buffer: Buffer, filename: string, contentType: string): NextResponse {
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Content-Length": String(buffer.length),
      "Cache-Control": "private, no-store",
    },
  });
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const id = parseWizardId((await params).id);
    const d = await getWizardProjectDetail(account.id, id);
    if (!d) return NextResponse.json({ error: { code: "NOT_FOUND", message: "需求不存在" } }, { status: 404 });

    const isEditing = d.status === "draft" || d.status === "need_info";
    const targetVersion = Number(d.versionNo) + (isEditing ? 1 : 0);
    const attachments = d.attachments.filter((a) => Number(a.versionNo) === (isEditing ? 0 : Number(d.versionNo)));
    const data = filePackDataOf({
      project: {
        reference: d.reference,
        title_zh: d.titleZh,
        background: d.background,
        usage_env: d.usageEnv,
        other_notes: d.otherNotes,
        internal_project_no: d.internalProjectNo,
        purpose: d.purpose,
        object_types: d.objectTypes.join(","),
        method: d.method,
        primary_ugt_code: d.primaryUgtCode,
        budget_amount: d.budgetAmount,
        budget_currency: d.budgetCurrency,
        budget_public: d.budgetPublic ? 1 : 0,
        max_price_amount: d.maxPriceAmount,
        funding_source: d.fundingSource,
        delivery_country: d.deliveryCountry,
        quote_deadline_at: d.quoteDeadlineAt,
        supplier_type: d.supplierType,
        contact_disclosure: d.contactDisclosure,
        compliance: d.compliance,
      },
      buyerOrgName: d.buyerOrgName || "",
      qaDeadlineAt: d.qaDeadlineAt,
      attachments: attachments.map((a) => ({ kind: a.kind, filename: a.filename })),
      versionNo: targetVersion,
    });
    const freshDocs = await buildGeneratedPlatformDocs(data);
    const doc = req.nextUrl.searchParams.get("doc") || "package";

    if (doc === "requirement_template") {
      return download(await buildRequirementSpecTemplate(data), "采购需求说明书（模板）.docx", DOCX_MIME);
    }
    if (doc === "procurement_file" || doc === "bid_format") {
      const kind = doc === "procurement_file" ? GENERATED_PROCUREMENT_FILE_KIND : GENERATED_BID_FORMAT_KIND;
      const chosen = freshDocs.find((x) => x.kind === kind);
      if (!chosen) return NextResponse.json({ error: { code: "NOT_FOUND", message: "文件不存在" } }, { status: 404 });
      return download(chosen.buffer, chosen.filename, chosen.contentType || DOCX_MIME);
    }
    if (doc !== "package") {
      return NextResponse.json({ error: { code: "INVALID_PARAMS", message: "不支持的文件包类型" } }, { status: 400 });
    }

    const attachmentDocs: FilePackDoc[] = [];
    for (const a of attachments) {
      const key = decodeURIComponent(a.fileUrl.replace(/^.*\/attachment-files\//, ""));
      const file = await getWizardAttachment(account.id, key);
      if (file) attachmentDocs.push({ kind: a.kind, filename: a.filename, contentType: file.contentType, buffer: file.buffer });
    }
    const zip = await buildFilePackZip({
      docs: freshDocs,
      attachments: attachmentDocs,
      reference: d.reference,
      versionNo: targetVersion,
      title: d.titleZh,
    });
    return download(zip, `采购文件包_${d.reference || d.id}_v${targetVersion}.zip`, "application/zip");
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
