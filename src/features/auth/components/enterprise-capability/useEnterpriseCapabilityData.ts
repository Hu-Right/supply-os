/**
 * 企业能力档案 — 数据域 Hook（自 EnterpriseCapabilitySection.tsx 拆出）
 *
 * @module features/auth/components/enterprise-capability/useEnterpriseCapabilityData
 * @description 能力项 CRUD 的全部状态与动作：load 拉档案、submitCapability/deleteCapability
 *              走能力接口；表单态也在此持有，视图组件只收 props 渲染。
 *
 *              错误态分两类（2026-10-31 修）：
 *                - `error`      = 整档加载失败，交给 DataState 渲染「错误 + 重试」；
 *                - `actionError` = 新增/删除/打开文件时的校验或接口错误，在表单旁内联展示。
 *              旧实现把两者塞进同一个 error，导致「能力名称没填」这种表单校验也会让
 *              DataState 把整块表单替换成空态（用户看到「请填写能力名称 + 重试」，无法继续输入）。
 *
 *              2026-11-19 摘除「证据资料」数据域（证据与能力项重复，见迁移 056）。
 */
import { useCallback, useEffect, useState } from "react";
import { api } from "@/core/http";
import { useLocale } from "@/core/i18n";
import type { CertOption, FieldValue, ProfileResponse } from "./shared";

export function useEnterpriseCapabilityData(enabled: boolean) {
  const { t } = useLocale();
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(false);
  /** 整档加载失败（DataState 错误态） */
  const [error, setError] = useState<string | null>(null);
  /** 表单/动作错误（列表与表单仍可见，内联提示） */
  const [actionError, setActionError] = useState<string | null>(null);

  /** 认证字典选项：证书下拉的数据源；拉取失败只影响下拉，不让整档加载失败 */
  const [certOptions, setCertOptions] = useState<CertOption[]>([]);
  const [capName, setCapName] = useState("");
  const [fields, setFields] = useState<Record<string, FieldValue>>({ noExpiry: true });
  const [savingCap, setSavingCap] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextProfile, certs] = await Promise.all([
        api<ProfileResponse>("/api/user/enterprise/capabilities"),
        api<CertOption[]>("/api/certifications").catch(() => [] as CertOption[]),
      ]);
      setProfile(nextProfile);
      setCertOptions(certs);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("capLoadFailed"));
    } finally {
      setLoading(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  const setField = (key: string, value: FieldValue) => setFields((prev) => ({ ...prev, [key]: value }));

  const buildCapabilityValue = (): Record<string, unknown> | null => {
    const f = fields;
    const str = (key: string) => (typeof f[key] === "string" ? String(f[key]).trim() : "");
    const validUntil = str("validUntil");
    if (!f.noExpiry && !validUntil) {
      setActionError(t("capCertExpiryRequired"));
      return null;
    }
    const code = str("code") || capName;
    return {
      kind: "certification",
      code,
      /** 名称快照：字典改名不影响历史记录 */
      name: capName,
      /** dictionary = 从字典选中（code 可直接匹配）；manual = 手填长尾 */
      source: certOptions.some((o) => o.code === code) ? "dictionary" : "manual",
      issuer: str("issuer") || null,
      noExpiry: f.noExpiry === true,
      validUntil: f.noExpiry ? null : validUntil,
    };
  };

  const submitCapability = async () => {
    setActionError(null);
    if (!capName.trim()) {
      setActionError(t("capNameRequired"));
      return;
    }
    const value = buildCapabilityValue();
    if (!value) return;
    setSavingCap(true);
    try {
      await api("/api/user/enterprise/capabilities", { method: "POST", body: { type: "certification", name: capName.trim(), value } });
      setCapName("");
      setFields({ noExpiry: true });
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("capSaveFailed"));
    } finally {
      setSavingCap(false);
    }
  };

  const deleteCapability = async (id: number) => {
    setActionError(null);
    try {
      await api(`/api/user/enterprise/capabilities/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : t("capDeleteFailed"));
    }
  };

  return {
    profile, loading, error, actionError, load,
    capName, setCapName, certOptions, fields, setField, savingCap, submitCapability, deleteCapability,
  };
}

export type EnterpriseCapabilityData = ReturnType<typeof useEnterpriseCapabilityData>;
