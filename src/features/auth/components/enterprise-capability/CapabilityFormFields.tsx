/**
 * 企业能力档案 — 证书表单字段（自 EnterpriseCapabilitySection.tsx 拆出）
 *
 * @module features/auth/components/enterprise-capability/CapabilityFormFields
 * @description 2026-12-07：非证书能力项已整体摘除，这里只渲染证书选择（150 字典）+ 有效期。
 *              纯受控渲染：值与变更全部来自 props（fields/setField），不含提交逻辑。
 */
import { useLocale } from "@/core/i18n";
import { Select } from "@/shared/ui";
import {
  CERT_CATEGORY_LABEL_KEYS,
  CERT_CATEGORY_ORDER,
  inputCls,
  type CertOption,
  type FieldValue,
} from "./shared";

export function CapabilityFormFields({
  fields,
  setField,
  certOptions = [],
  setName,
}: {
  fields: Record<string, FieldValue>;
  setField: (key: string, value: FieldValue) => void;
  /** 认证字典选项：为空时下拉只有占位项 */
  certOptions?: CertOption[];
  /** 选中字典项后回填能力项名称，避免用户手抄 */
  setName?: (name: string) => void;
}) {
  const { t } = useLocale();
  const currentCode = String(fields.code ?? "");
  const grouped = CERT_CATEGORY_ORDER
    .map((cat) => ({ cat, items: certOptions.filter((o) => o.category === cat) }))
    .filter((g) => g.items.length > 0);

  const dateAndExpiry = (
    <>
      <input type="date" value={String(fields.validUntil ?? "")} onChange={(e) => setField("validUntil", e.target.value)} className={inputCls} disabled={fields.noExpiry === true} />
      <label className="flex items-center gap-1 min-h-11 sm:min-h-0 text-2xs text-muted-foreground">
        <input type="checkbox" className="h-4 w-4 shrink-0" checked={fields.noExpiry === true} onChange={(e) => setField("noExpiry", e.target.checked)} />
        {t("capNoExpiry")}
      </label>
    </>
  );

  // 2026-11-27：证书只认 150 字典——不提供「其他/手动录入」，保证 code 一定在字典内
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Select
          value={currentCode}
          onChange={(e) => {
            const v = e.target.value;
            setField("code", v);
            const opt = certOptions.find((o) => o.code === v);
            if (opt && setName) setName(opt.name);
          }}
          className={inputCls}
          aria-label={t("capCertSelectPlaceholder")}
        >
          <option value="">{t("capCertSelectPlaceholder")}</option>
          {grouped.map((g) => (
            <optgroup key={g.cat} label={t(CERT_CATEGORY_LABEL_KEYS[g.cat] ?? g.cat)}>
              {g.items.map((o) => (
                <option key={o.id} value={o.code}>{o.name}</option>
              ))}
            </optgroup>
          ))}
        </Select>
        {dateAndExpiry}
      </div>
    </div>
  );
}
