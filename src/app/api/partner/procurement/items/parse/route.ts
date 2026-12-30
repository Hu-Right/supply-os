import { NextRequest, NextResponse } from "next/server";
import { getWizardAccount, WizardError } from "@/partner/server/procurement-wizard";
import { unauthenticatedWizard, wizardErrorResponse } from "@/partner/server/wizard-http";
import { parseProductList, ProductListHeaderError } from "@/partner/lib/spreadsheet";

/** POST /api/partner/procurement/items/parse — 上传 Excel 产品清单，解析为明细（不落库） */
export async function POST(req: NextRequest) {
  const account = await getWizardAccount();
  if (!account) return unauthenticatedWizard();
  try {
    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) throw new WizardError(400, "请使用 multipart/form-data 格式上传");
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) throw new WizardError(400, "请选择要导入的清单文件");
    if (file.size > 5 * 1024 * 1024) throw new WizardError(400, "文件不能超过 5MB");
    if (!file.name.toLowerCase().endsWith(".xlsx")) throw new WizardError(400, "仅支持 .xlsx");
    try {
      const parsed = await parseProductList(Buffer.from(await file.arrayBuffer()), file.name, { requireHeader: true });
      if (parsed.items.length === 0) throw new WizardError(400, "未从文件中识别出任何产品行");
      return NextResponse.json({ items: parsed.items, skipped: parsed.skipped });
    } catch (err) {
      if (err instanceof WizardError) throw err;
      if (err instanceof ProductListHeaderError) {
        throw new WizardError(400, "表头不符合平台标准模板：必须包含「产品/服务名称」列，请下载模板后填写");
      }
      throw new WizardError(400, "清单解析失败，请检查文件格式");
    }
  } catch (err) {
    return wizardErrorResponse(err);
  }
}
