import { NextRequest, NextResponse } from "next/server";
import {
  getWizardAccount,
  getWizardAttachment,
  WizardError,
} from "@/partner/server/procurement-wizard";
import { unauthenticatedWizard, wizardErrorResponse } from "@/partner/server/wizard-http";

interface Ctx {
  params: Promise<{ filename: string }>;
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const filename = decodeURIComponent((await params).filename);
    const file = await getWizardAttachment(account.id, filename);
    if (!file) throw new WizardError(404, "附件不存在");
    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.buffer.length),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
