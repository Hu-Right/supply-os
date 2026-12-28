/** RFQ 发布时对供应商类型的要求与供应商报价时自述类型的匹配规则。 */
export const SUPPLIER_TYPE_DECLARATIONS = [
  "manufacturer",
  "authorized_agent",
  "trader",
  "other",
] as const;

export type SupplierTypeDeclaration = (typeof SUPPLIER_TYPE_DECLARATIONS)[number];

export function isSupplierTypeDeclaration(value: unknown): value is SupplierTypeDeclaration {
  return typeof value === "string"
    && (SUPPLIER_TYPE_DECLARATIONS as readonly string[]).includes(value);
}

export function supplierTypeSatisfies(
  requirement: string | null | undefined,
  declaration: string | null | undefined,
): boolean {
  if (!requirement || requirement === "any") return true;
  if (!declaration) return false;
  if (requirement === "manufacturer_only") return declaration === "manufacturer";
  if (requirement === "manufacturer_or_agent") {
    return declaration === "manufacturer" || declaration === "authorized_agent";
  }
  // 未知要求不擅自拦截，保留人工资格审查。
  return true;
}
