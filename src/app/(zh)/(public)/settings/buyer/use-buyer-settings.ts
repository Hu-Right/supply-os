"use client";

/**
 * 采购方认证页的状态与副作用（控制器 hook）
 *
 * @module settings/buyer/use-buyer-settings
 * @description 从 page-client 拆出：主体信息/风险/重复项、表单、执照与授权文件、
 *              加载与保存。渲染层只读 scope。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "@/core/i18n";
import { api } from "@/core/http";
import { fetchMyBuyerWithVerifications, saveBuyer, type BuyerInfo, type SupplierLicenseOption } from "@/features/procurement-demand/api";
import {
} from "@/shared/constants/external-procurement-rules";
import { missingBuyerFields } from "@/shared/constants/buyer-form";
import {
  DEFAULT_REGISTRATION_ID_TYPE,
  REGISTRATION_ID_ERROR_ZH,
  REGISTRATION_ID_FIELD_LABELS,
  isRegistrationIdType,
  validateRegistrationId,
  type RegistrationIdType,
} from "@/shared/constants/registration-id";
import { countryName, countryOptions, guessCountryCode } from "@/shared/constants/countries";


export function useBuyerSettings() {
  const { t, locale } = useLocale();
  const [buyer, setBuyer] = useState<BuyerInfo | null>(null);
  const [riskFlags, setRiskFlags] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<Array<{ buyerId: number; orgName: string; matchedField: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [messageCls, setMessageCls] = useState("bg-secondary-50 text-secondary-700");
  // 只保留"有消费方"或"核验需要"的字段；下线字段不提交 = 保持库里原值（upsertBuyer 只写提交的键）
  const [form, setForm] = useState({
    orgName: "", buyerRole: "end_buyer",
    country: "", regNoType: "uscc", regNo: "", taxNo: "",
    website: "", officialEmail: "", officialPhone: "",
    externalRules: "",
    authContactName: "", authContactPhone: "", authContactEmail: "",
  });
  const [licenseFile, setLicenseFile] = useState<File[]>([]);
  const [licenseError, setLicenseError] = useState("");
  /** 同账号供应商执照（可选沿用；只共享文件，不共享审核结论） */
  const [supplierLicense, setSupplierLicense] = useState<SupplierLicenseOption | null>(null);
  /** 采购方留存的执照 hash 与供应商当前执照不同 */
  const [licenseStale, setLicenseStale] = useState(false);
  /** 本次保存沿用供应商执照（未重新上传） */
  const [reuseLicense, setReuseLicense] = useState<{ key: string; url: string; hash: string } | null>(null);
  const [authDocFile, setAuthDocFile] = useState<File[]>([]);
  const [authDocError, setAuthDocError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const countrySelectOptions = useMemo(
    () => countryOptions(locale).map((item) => ({ value: item.code, label: `${item.name}（${item.code}）` })),
    [locale],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // 核验历史不再在认证页展示（统一走站内通知）；这里只取主体、查重与风险提示
      const { buyer: b, duplicates: dups, riskFlags: risks, supplierLicense: sl, licenseStale: stale } = await fetchMyBuyerWithVerifications();
      setDuplicates(dups);
      setRiskFlags(risks);
      setSupplierLicense(sl);
      setLicenseStale(stale);
      if (b) {
        setBuyer(b);
        setForm((p) => ({
          ...p,
          orgName: b.orgName, buyerRole: b.buyerRole || "end_buyer",
          country: b.countryCode || guessCountryCode(b.country) || "",
          regNoType: isRegistrationIdType(b.regNoType) ? b.regNoType : DEFAULT_REGISTRATION_ID_TYPE,
          regNo: b.regNo, taxNo: b.taxNo,
          website: b.website, officialEmail: b.officialEmail, officialPhone: b.officialPhone,
          externalRules: b.externalRules,
          // 联系人已合并到 auth_contact_*：老数据由迁移 022 从 leader_* 回填，
          // leader_* 已随结构收敛退役，前端不再兜底
          authContactName: b.authContactName || "",
          authContactPhone: b.authContactPhone || "",
          authContactEmail: b.authContactEmail || "",
        }));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onSave = async () => {
    // 每一次保存都校验：页面标了 `*` 就必须齐全（首次创建与后续补件同一口径）。
    // 2026-11 缺陷：原逻辑只在 !buyer 时校验，已存在主体把必填项清空也能保存。
    const missing = missingBuyerFields({
      orgName: form.orgName,
      buyerRole: form.buyerRole,
      country: form.country,
      regNo: form.regNo,
      officialEmail: form.officialEmail,
      authContactName: form.authContactName,
      hasLicense: Boolean(buyer?.licenseFileUrl) || Boolean(reuseLicense) || licenseFile.length > 0,
      hasAgentAuthDoc: Boolean(buyer?.agentAuthFileUrl) || authDocFile.length > 0,
    });
    if (missing.length > 0) {
      const labels = missing.map((key) => {
        switch (key) {
          case "org_name": return t("pc_borgname");
          case "buyer_role": return t("pc_brole");
          case "country": return t("pc_bcountry");
          case "reg_no": return t("pc_bregno");
          case "official_email": return t("pc_bemail");
          case "auth_contact_name": return t("pc_bauthcontact_name");
          case "license": return t("pc_blicense");
          case "agent_auth_doc": return t("pc_bauthdoc");
        }
        return key;
      });
      setMessage(`${t("pc_err_required")}：${labels.join("、")}`);
      setMessageCls("bg-red-50 text-red-700");
      return;
    }
    // 注册标识分级校验（与 POST/PUT 服务端同口径）：USCC 严格 18 位，香港/海外宽松
    const regVerdict = validateRegistrationId(form.regNoType as RegistrationIdType, form.regNo);
    if (!regVerdict.ok) {
      const fallback = REGISTRATION_ID_ERROR_ZH[regVerdict.code];
      setMessage(t(`pc_bregid_err_${regVerdict.code}`) || fallback);
      setMessageCls("bg-red-50 text-red-700");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      let licenseKey: string | null = reuseLicense?.key ?? null;
      let licenseHash: string | null = reuseLicense?.hash ?? null;
      if (licenseFile.length > 0 && licenseFile[0]) {
        const fd = new FormData();
        fd.append("file", licenseFile[0]);
        const r = await api<{ url: string; fileHash: string }>("/api/procurement/buyer/license-upload", {
          method: "POST",
          body: fd,
        });
        licenseKey = r.url.replace("/api/user/enterprise/license/", "");
        licenseHash = r.fileHash;
      }
      let agentAuthKey: string | null = null;
      let agentAuthHash: string | null = null;
      // 与表单条件显示同一口径：只有「采购方授权代理」才上传代理授权文件。
      // 防止先选了文件、再把角色改回自采，保存时仍把无关文件传上去。
      if (form.buyerRole === "authorized_agent" && authDocFile.length > 0 && authDocFile[0]) {
        const fd = new FormData();
        fd.append("file", authDocFile[0]);
        const r = await api<{ url: string; fileHash: string; filename: string }>(
          "/api/procurement/buyer/auth-doc",
          { method: "POST", body: fd },
        );
        agentAuthKey = r.filename;
        agentAuthHash = r.fileHash;
      }
      await saveBuyer({
        ...form,
        country: form.country ? countryName(form.country, locale) : "",
        countryCode: form.country,
        ...(licenseKey ? { license_file_key: licenseKey, license_file_hash: licenseHash } : {}),
        ...(agentAuthKey ? { agentAuthFileKey: agentAuthKey } : {}),
        ...(agentAuthHash ? { agentAuthFileHash: agentAuthHash } : {}),
      });
      setMessage(t("pc_bsave_ok"));
      setMessageCls("bg-teal-50 text-teal-800");
      setLicenseFile([]);
      setReuseLicense(null);
      setAuthDocFile([]);
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (err) {
      setMessage((err as Error).message || t("pc_bsave_fail"));
      setMessageCls("bg-red-50 text-red-700");
    } finally {
      setSaving(false);
    }
  };

  const inputCls = "mt-1 w-full rounded-lg border border-secondary-300 px-3 py-2 text-sm focus:border-teal-500";
  /** 字段说明：告诉用户"为什么需要"，而不是再加一条规则 */
  const labelCls = "text-sm font-semibold text-secondary-700 block";
  const f = (k: keyof typeof form, v: string) => setForm((p) => ({ ...p, [k]: v }));
  // 注册标识类型：号码字段的标签/占位随所选类型切换（默认按注册国家推导，用户可改）
  const regIdType: RegistrationIdType = isRegistrationIdType(form.regNoType)
    ? form.regNoType
    : DEFAULT_REGISTRATION_ID_TYPE;
  const regIdField = REGISTRATION_ID_FIELD_LABELS[regIdType];
  /** 采购主体 namespace 的文案键（pc_bregid_*），缺失时回退共享中文兜底 */
  const regIdLabel = t(`pc_bregid_${regIdType}`) || regIdField.fallback;
  const regIdPlaceholder = t(`pc_bregid_ph_${regIdType}`) || "";
  const roleOptions = ["end_buyer", "authorized_agent", "general_contractor", "intermediary"];

  /** 当前状态（唯一权威）——文案只给"处于什么状态"，意见单独成块，等待时长单独算 */
  const statusBanner = buyer
    ? buyer.status === "verified"
      ? { cls: "bg-teal-50 border-teal-200 text-teal-800", badge: "bg-teal-100 text-teal-800", text: t("pc_bflow_verified_done") }
      : buyer.status === "need_info"
        ? { cls: "bg-amber-50 border-amber-200 text-amber-800", badge: "bg-amber-100 text-amber-800", text: t("pc_bflow_need_info") }
        : buyer.status === "restricted"
          ? { cls: "bg-red-50 border-red-200 text-red-700", badge: "bg-red-100 text-red-700", text: t("pc_bflow_restricted") }
          : { cls: "bg-amber-50 border-amber-200 text-amber-800", badge: "bg-amber-100 text-amber-800", text: t("pc_bflow_pending") }
    : { cls: "bg-blue-50 border-blue-200 text-blue-800", badge: "bg-blue-100 text-blue-800", text: t("pc_bflow_new") };

  /** 等待时长（仅在"已提交待核验"时有意义）：显示为天数或小时 */
  const waited =
    buyer?.submittedAt && buyer.status === "pending"
      ? (() => {
          const sec = Math.max(0, Math.floor(Date.now() / 1000) - buyer.submittedAt);
          const days = Math.floor(sec / 86400);
          return days >= 1
            ? t("pc_bstatus_wait_days", { days })
            : t("pc_bstatus_wait_hours", { hours: Math.floor(sec / 3600) });
        })()
      : "";

  /** 下一步 CTA：跳转而不是"提示用户自己去找表单" */
  const goForm = () => {
    const el = typeof document === "undefined" ? null : document.getElementById("buyer-form");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  /** 沿用同账号供应商认证的营业执照（保存时服务端再校验同主体） */
  const applySupplierLicense = () => {
    if (!supplierLicense) return;
    setReuseLicense({ key: supplierLicense.filename, url: supplierLicense.url, hash: supplierLicense.hash ?? "" });
    setLicenseFile([]);
    setLicenseError("");
  };
  /** 用户选择重新上传时，取消沿用 */
  const onLicenseFilesChange = (files: File[]) => {
    setLicenseFile(files);
    if (files.length > 0) setReuseLicense(null);
  };

  return {
    regIdType,
    buyer,
    setBuyer,
    riskFlags,
    setRiskFlags,
    duplicates,
    setDuplicates,
    loading,
    setLoading,
    saving,
    setSaving,
    message,
    setMessage,
    messageCls,
    setMessageCls,
    form,
    setForm,
    licenseFile,
    setLicenseFile,
    licenseError,
    setLicenseError,
    supplierLicense,
    licenseStale,
    reuseLicense,
    applySupplierLicense,
    onLicenseFilesChange,
    authDocFile,
    setAuthDocFile,
    authDocError,
    setAuthDocError,
    t,
    locale,
    fileRef,
    countrySelectOptions,
    load,
    onSave,
    inputCls,
    labelCls,
    f,
    regIdField,
    regIdLabel,
    regIdPlaceholder,
    roleOptions,
    statusBanner,
    waited,
    goForm,
  };
}

export type BuyerSettingsScope = ReturnType<typeof useBuyerSettings>;
