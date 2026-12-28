/**
 * 跨仓采购发布口径对账（主站 vs 代理子站）。
 *
 * 断言两仓共享的枚举、状态机和向导选项键完全一致，防止只改一侧后静默漂移。
 * 运行：npm run check:procurement-parity
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const mainRoot = process.cwd();
const partnerRoot = path.resolve(
  process.env.PARTNER_PORTAL_ROOT ?? path.join(mainRoot, "..", "partner-portal"),
);
if (!fs.existsSync(partnerRoot)) {
  console.error(`找不到代理仓库：${partnerRoot}`);
  process.exit(1);
}

async function load(root: string, relative: string): Promise<Record<string, unknown>> {
  return await import(pathToFileURL(path.join(root, relative)).href) as Record<string, unknown>;
}

function stable(value: unknown): string {
  return JSON.stringify(value);
}

const constantKeys = [
  "PROJECT_STATUS",
  "PROJECT_CLOSE_REASON",
  "CONTRACT_STATUS",
  "PROJECT_PURPOSE",
  "OBJECT_TYPES",
  "INSTALL_NEEDS",
  "REVIEW_STAGE",
  "REVIEW_RESULT",
  "AUTO_REVIEWER",
  "PROCUREMENT_METHOD",
  "PROCUREMENT_METHOD_AVAILABLE",
  "TENDER_PUBLISH_MODE",
  "TENDER_STATUS",
  "RESPONSE_STATUS",
  "RESPONSE_TRANSITIONS",
  "AWARD_METHOD",
  "AWARD_METHOD_BY_METHOD",
  "PROJECT_TRANSITIONS",
  "PROJECT_REF_PREFIX",
  "TENDER_NO_PREFIX",
  "CONTRACT_NO_PREFIX",
] as const;

const modelKeys = [
  "OBJECT_OPTIONS",
  "METHOD_OPTIONS",
  "PURPOSE_OPTIONS",
  "COMPLIANCE_OPTIONS",
  "INSTALL_NEEDS",
  "PAYMENT_PRESET_KEYS",
] as const;

const [mainConstants, partnerConstants] = await Promise.all([
  load(mainRoot, "src/shared/constants/procurement.ts"),
  load(partnerRoot, "src/shared/constants/procurement.ts"),
]);
const [mainModel, partnerModel] = await Promise.all([
  load(mainRoot, "src/features/procurement-demand/wizard-model.ts"),
  load(partnerRoot, "src/features/procurement-demand/wizard-model.ts"),
]);

const differences: string[] = [];
for (const key of constantKeys) {
  if (stable(mainConstants[key]) !== stable(partnerConstants[key])) differences.push(`constants.${key}`);
}
for (const key of modelKeys) {
  if (stable(mainModel[key]) !== stable(partnerModel[key])) differences.push(`wizard-model.${key}`);
}

if (differences.length > 0) {
  console.error(`❌ 主站/代理采购口径不一致：${differences.join(", ")}`);
  process.exit(1);
}

console.log(`✅ 主站/代理采购口径一致：${constantKeys.length + modelKeys.length} 项共享定义`);
