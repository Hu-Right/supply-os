import { NextRequest, NextResponse } from "next/server";
import {
  addWizardAttachment,
  getWizardAccount,
  WizardError,
} from "@/partner/server/procurement-wizard";
import {
  parseWizardId,
  unauthenticatedWizard,
  wizardErrorResponse,
} from "@/partner/server/wizard-http";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const id = parseWizardId((await params).id);
    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      throw new WizardError(400, "请使用 multipart/form-data 格式上传");
    }
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) throw new WizardError(400, "请选择要上传的文件");
    const kind = String(formData.get("kind") || "requirement");
    const lotNo = String(formData.get("lotNo") || "").trim() || null;
    const added = await addWizardAttachment(account.id, id, {
      filename: file.name,
      contentType: file.type,
      buffer: Buffer.from(await file.arrayBuffer()),
      kind,
      lotNo,
    });
    return NextResponse.json(added);
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
