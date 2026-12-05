"use client";

/**
 * 费用中心的状态与副作用（控制器 hook）
 *
 * @module features/billing/use-billing-center
 * @description 从 BillingCenter 拆出：订单/订阅/企业主体/发票申请的状态与加载、
 *              开票表单与提交。渲染层只读 scope。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
} from "lucide-react";
import { useAuth } from "@/core/auth";
import { apiCached } from "@/core/http";
import { fetchOrders } from "@/features/payment/api";
import type { OrderRecord } from "@/features/payment/api";
import { fetchMembershipStatus } from "@/core/api/membership";
import type { MembershipStatusView } from "@/types/membership";
import type { InvoiceRequestView, CreateInvoiceRequestInput } from "@/types/billing";
import { fetchInvoiceRequests, createInvoiceRequest, searchCompanyTitles } from "./api";
import type { CompanyLookupItem } from "./api";
import {
  PLAN_LABEL,
  dateOnly,
  orderProductLabel,
  type EnterpriseResult,
  type View,
} from "./billing-model";


export function useBillingCenter() {
  const { authUser } = useAuth();
  const [view, setView] = useState<View>("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [status, setStatus] = useState<MembershipStatusView | null>(null);
  const [enterprise, setEnterprise] = useState<EnterpriseResult | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRequestView[]>([]);

  // 开票弹窗
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceType, setInvoiceType] = useState<"normal" | "special">("normal");
  const [invoiceTitle, setInvoiceTitle] = useState("");
  const [taxNo, setTaxNo] = useState("");
  const [email, setEmail] = useState("");
  const [addressPhone, setAddressPhone] = useState("");
  const [buyerType, setBuyerType] = useState<"enterprise" | "personal">("enterprise");
  const [phone, setPhone] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [companyOptions, setCompanyOptions] = useState<CompanyLookupItem[]>([]);
  const [companyLoading, setCompanyLoading] = useState(false);
  const [showCompanyOptions, setShowCompanyOptions] = useState(false);
  const [selectedOrders, setSelectedOrders] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [detailOrder, setDetailOrder] = useState<OrderRecord | null>(null);

  const load = useCallback(async () => {
    if (!authUser) return;
    setLoading(true);
    setError("");
    const [orderRes, statusRes, entRes, invoiceRes] = await Promise.allSettled([
      fetchOrders({ limit: 50 }),
      fetchMembershipStatus(true),
      // 与 useEnterpriseInfo 共用飞行中去重：同一页面上两处都会读企业信息
      apiCached<EnterpriseResult>("/api/user/enterprise", 0),
      fetchInvoiceRequests(),
    ]);
    if (orderRes.status === "fulfilled") setOrders(orderRes.value.list ?? []);
    else setError("订单加载失败，请刷新重试");
    if (statusRes.status === "fulfilled") setStatus(statusRes.value);
    if (entRes.status === "fulfilled") setEnterprise(entRes.value);
    if (invoiceRes.status === "fulfilled") setInvoices(invoiceRes.value);
    setLoading(false);
  }, [authUser]);

  useEffect(() => {
    if (!authUser) {
      setLoading(false);
      return;
    }
    void load();
  }, [authUser, load]);

  useEffect(() => {
    if (enterprise?.enterprise) {
      setInvoiceTitle((v) => v || enterprise.enterprise?.company || "");
      setTaxNo((v) => v || enterprise.enterprise?.creditCode || "");
    }
  }, [enterprise]);

  const paidOrders = useMemo(() => orders.filter((o) => o.status === "paid"), [orders]);
  const invoicedOrderNos = useMemo(
    () => new Set(invoices.flatMap((i) => i.orderNos)),
    [invoices],
  );
  const eligibleOrders = useMemo(
    () => paidOrders.filter((o) => !invoicedOrderNos.has(o.orderNo)),
    [paidOrders, invoicedOrderNos],
  );
  const payable = useMemo(
    () => eligibleOrders.reduce((sum, o) => sum + Number(o.amount || 0), 0),
    [eligibleOrders],
  );
  const pendingInvoices = invoices.filter((i) => i.status === "pending" || i.status === "issuing").length;
  const subscription = status?.subscription ?? null;
  const subPlanLabel = status?.plan?.nameZh
    || (subscription?.planCode ? PLAN_LABEL[subscription.planCode] ?? subscription.planCode : "");
  const hasActivePlan = Boolean(status?.plan);
  const expiresAt = dateOnly(subscription?.expiresAt ?? null);

  // 账单流水：支付为正、退款为负（按订单状态近似，真实退款金额以退款单为准）
  const bills = useMemo(
    () =>
      orders
        .map((o) => ({
          time: dateOnly(o.paidAt ?? o.createdAt),
          type: o.status === "refunded" ? "退款" : "订单支付",
          desc: `${orderProductLabel(o)}（${o.orderNo}）`,
          amount: o.status === "refunded" ? -Number(o.amount || 0) : Number(o.amount || 0),
          status: o.status,
        }))
        .sort((a, b) => (a.time < b.time ? 1 : -1)),
    [orders],
  );
  const netAmount = bills.filter((b) => b.status === "paid").reduce((s, b) => s + b.amount, 0);

  const openInvoice = () => {
    setInvoiceType("normal");
    setSelectedOrders(eligibleOrders.map((o) => o.orderNo));
    setSubmitError("");
    setSubmitted(false);
    setInvoiceOpen(true);
  };

  const selectedAmount = useMemo(
    () =>
      eligibleOrders
        .filter((o) => selectedOrders.includes(o.orderNo))
        .reduce((sum, o) => sum + Number(o.amount || 0), 0),
    [eligibleOrders, selectedOrders],
  );

  const handleTitleChange = (value: string) => {
    setInvoiceTitle(value);
    // 手工改名后旧税号可能不匹配，清空重新检索/填写
    setTaxNo("");
    setShowCompanyOptions(value.trim().length >= 2);
  };

  const selectCompany = (item: CompanyLookupItem) => {
    setInvoiceTitle(item.title);
    setTaxNo(item.taxNo);
    setShowCompanyOptions(false);
  };

  // 企业抬头检索（防抖 300ms；失败静默，不阻塞手工填写）
  useEffect(() => {
    if (!invoiceOpen || buyerType !== "enterprise") {
      setCompanyOptions([]);
      setShowCompanyOptions(false);
      return;
    }
    const keyword = invoiceTitle.trim();
    if (keyword.length < 2) {
      setCompanyOptions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setCompanyLoading(true);
      try {
        const items = await searchCompanyTitles(keyword);
        if (!cancelled) {
          setCompanyOptions(items);
          setShowCompanyOptions(items.length > 0);
        }
      } catch {
        if (!cancelled) setCompanyOptions([]);
      } finally {
        if (!cancelled) setCompanyLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [invoiceTitle, invoiceOpen, buyerType]);

  const submitInvoice = async () => {
    setSubmitError("");
    if (selectedOrders.length === 0) {
      setSubmitError("请至少勾选一笔可开票订单");
      return;
    }
    if (!invoiceTitle.trim() || !email.trim()) {
      setSubmitError(buyerType === "personal" ? "请填写个人姓名与接收邮箱" : "请填写发票抬头与接收邮箱");
      return;
    }
    if (buyerType === "enterprise" && invoiceType === "special"
      && (!taxNo.trim() || !addressPhone.trim() || !phone.trim())) {
      setSubmitError("增值税专用发票需填写税号、注册地址与联系电话");
      return;
    }
    const input: CreateInvoiceRequestInput = {
      orderNos: selectedOrders,
      amount: Number(selectedAmount.toFixed(2)),
      invoiceType: buyerType === "personal" ? "normal" : invoiceType,
      title: invoiceTitle.trim(),
      taxNo: buyerType === "personal" ? null : taxNo.trim() || null,
      email: email.trim(),
      addressPhone: buyerType === "personal" ? null : addressPhone.trim() || null,
      buyerType,
      phone: phone.trim() || null,
      bankName: buyerType === "personal" ? null : bankName.trim() || null,
      bankAccount: buyerType === "personal" ? null : bankAccount.trim() || null,
    };
    setSubmitting(true);
    try {
      const created = await createInvoiceRequest(input);
      setInvoices((prev) => [created, ...prev]);
      setInvoiceOpen(false);
      setSubmitted(true);
      setView("invoices");
    } catch {
      setSubmitError("提交失败，请稍后重试或联系客服");
    } finally {
      setSubmitting(false);
    }
  };


  return {
    view,
    setView,
    loading,
    setLoading,
    error,
    setError,
    orders,
    setOrders,
    status,
    setStatus,
    enterprise,
    setEnterprise,
    invoices,
    setInvoices,
    invoiceOpen,
    setInvoiceOpen,
    invoiceType,
    setInvoiceType,
    invoiceTitle,
    setInvoiceTitle,
    taxNo,
    setTaxNo,
    email,
    setEmail,
    addressPhone,
    setAddressPhone,
    buyerType,
    setBuyerType,
    phone,
    setPhone,
    bankName,
    setBankName,
    bankAccount,
    setBankAccount,
    companyOptions,
    setCompanyOptions,
    companyLoading,
    setCompanyLoading,
    showCompanyOptions,
    setShowCompanyOptions,
    selectedOrders,
    setSelectedOrders,
    submitting,
    setSubmitting,
    submitError,
    setSubmitError,
    submitted,
    setSubmitted,
    detailOrder,
    setDetailOrder,
    authUser,
    load,
    paidOrders,
    invoicedOrderNos,
    eligibleOrders,
    payable,
    pendingInvoices,
    subscription,
    subPlanLabel,
    hasActivePlan,
    expiresAt,
    bills,
    netAmount,
    openInvoice,
    selectedAmount,
    handleTitleChange,
    selectCompany,
    submitInvoice,
  };
}

export type BillingCenterScope = ReturnType<typeof useBillingCenter>;
