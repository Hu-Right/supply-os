"use client";

// i18n-allow-file: 主站 · 国家行业代理申请（中文主站页面）
import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, Globe2, ListChecks, ShieldCheck } from "lucide-react";
import { ISIC_REV5_TREE, findIsicNode, isicPath } from "@/shared/data/isicRev5";

const SELECT_CLASS =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400";

export default function ApplyForm({
  account,
  initialCountryCode,
  portalBase,
  countryOptions,
}: {
  account: { name: string; org: string } | null;
  initialCountryCode: string;
  portalBase: string;
  countryOptions: { code: string; name: string }[];
}) {
  const [countryCode, setCountryCode] = useState(initialCountryCode);
  const [sectionCode, setSectionCode] = useState("");
  const [divisionCode, setDivisionCode] = useState("");
  const [groupCode, setGroupCode] = useState("");
  const [classCode, setClassCode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [applicantName, setApplicantName] = useState("");
  const [applicantOrg, setApplicantOrg] = useState("");
  const [applicantPhone, setApplicantPhone] = useState("");
  const [applicantEmail, setApplicantEmail] = useState("");

  const country = countryOptions.find((c) => c.code === countryCode) || null;
  const section = ISIC_REV5_TREE.find((n) => n.code === sectionCode) || null;
  const divisions = section?.children || [];
  const division = divisions.find((n) => n.code === divisionCode) || null;
  const groups = division?.children || [];
  const group = groups.find((n) => n.code === groupCode) || null;
  const classes = group?.children || [];
  const industry = useMemo(() => findIsicNode(classCode), [classCode]);
  const selectedPath = industry ? isicPath(industry.code) : [];
  const canSubmit = Boolean(country && industry && industry.level === 4);

  function goLogin() {
    const here = window.location.pathname + window.location.search;
    window.location.assign(`${portalBase}/login?next=${encodeURIComponent(window.location.origin + here)}`);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNeedsLogin(false);
    if (!country) return setError("请选择国家或地区");
    if (!industry || industry.level !== 4) return setError("请选择完整的 ISIC 行业分类（门类 → 大类 → 中类 → 小类）");
    if (!account) {
      if (applicantName.trim().length < 2 || applicantName.trim().length > 50) return setError("请填写 2-50 个字符的姓名");
      if (applicantOrg.trim().length < 2 || applicantOrg.trim().length > 80) return setError("请填写 2-80 个字符的机构或单位名称");
      if (!/^1[3-9]\d{9}$/.test(applicantPhone.replace(/\D/g, ""))) return setError("请输入正确的 11 位手机号");
      if (applicantEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicantEmail.trim())) return setError("邮箱格式不正确");
    }
    setSubmitting(true);
    try {
      const applicant = account
        ? {}
        : {
            name: applicantName.trim(),
            org: applicantOrg.trim(),
            phone: applicantPhone.trim(),
            email: applicantEmail.trim(),
          };
      const res = await fetch("/api/partners/applications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ countryCode, industryCode: industry.code, ...applicant }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; accountCreated?: boolean; error?: { message?: string; code?: string } }
        | null;
      if (res.status === 401) {
        const next = window.location.pathname + window.location.search;
        window.location.assign(`${portalBase}/login?next=${encodeURIComponent(window.location.origin + next)}`);
        return;
      }
      if (!res.ok || !data?.ok) {
        if (data?.error?.code === "ACCOUNT_EXISTS") setNeedsLogin(true);
        throw new Error(data?.error?.message || "提交失败，请稍后再试");
      }
      setAccountCreated(Boolean(data.accountCreated));
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败，请稍后再试");
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <section className="rounded-2xl border border-teal-200 bg-white px-6 py-10 text-center shadow-sm sm:px-10">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-teal-50 text-teal-700">
          <CheckCircle2 size={30} />
        </div>
        <h2 className="mt-4 text-2xl font-black text-slate-900">申请已提交</h2>
        <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-slate-600">
          你已申请「{country?.name} · {industry?.nameZh}」国家行业代理。
          {accountCreated
            ? "已为你的手机号创建合作伙伴账号；后续在合作伙伴门户用手机号和验证码登录，即可查看审核进度，审核通过后还能发布采购需求。"
            : "平台审核通过后会开放内容发布权限，审核结果和退回原因可在「我的申请」查看。"}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <a href={`${portalBase}/applications`} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-800">
            查看我的申请 <ArrowRight size={15} />
          </a>
          <Link href="/partners/countries" className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            返回国家代理名录
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <form onSubmit={submit} noValidate>
          {!account ? (
            <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="text-sm font-bold text-slate-900">申请人信息</div>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                还没有合作伙伴账号也可以直接申请。提交后会为下面这个手机号创建合作伙伴账号，后续在合作伙伴门户用手机验证码登录即可查看审核进度。
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-500">姓名</span>
                  <input id="apply-name" className={SELECT_CLASS} maxLength={50} autoComplete="name" value={applicantName} onChange={(e) => setApplicantName(e.target.value)} placeholder="请输入真实姓名" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-500">机构 / 单位</span>
                  <input id="apply-org" className={SELECT_CLASS} maxLength={80} autoComplete="organization" value={applicantOrg} onChange={(e) => setApplicantOrg(e.target.value)} placeholder="请输入所在公司、机构或单位" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-500">手机号</span>
                  <input id="apply-phone" className={SELECT_CLASS} type="tel" inputMode="numeric" maxLength={11} autoComplete="tel" value={applicantPhone} onChange={(e) => setApplicantPhone(e.target.value.replace(/\D/g, "").slice(0, 11))} placeholder="请输入 11 位手机号" />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-500">邮箱（选填）</span>
                  <input id="apply-email" className={SELECT_CLASS} type="email" maxLength={190} autoComplete="email" value={applicantEmail} onChange={(e) => setApplicantEmail(e.target.value)} placeholder="用于接收平台通知" />
                </label>
              </div>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="apply-country" className="mb-2 block text-sm font-semibold text-slate-800">国家 / 地区</label>
            <select id="apply-country" className={SELECT_CLASS} value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
              <option value="">请选择国家或地区</option>
              {countryOptions.map((c) => (<option key={c.code} value={c.code}>{c.name}</option>))}
            </select>
          </div>

          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Globe2 size={15} className="text-teal-700" /> 行业 · ISIC Rev.5
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-500">逐级选择到小类，最终以 ISIC 小类（4 位数字）作为代理行业范围。</p>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-500">门类（Section）</span>
                <select id="apply-section" className={SELECT_CLASS} value={sectionCode} onChange={(e) => {
                  setSectionCode(e.target.value); setDivisionCode(""); setGroupCode(""); setClassCode("");
                }}>
                  <option value="">请选择门类</option>
                  {ISIC_REV5_TREE.map((n) => (<option key={n.code} value={n.code}>{n.code} · {n.nameZh}</option>))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-500">大类（Division）</span>
                <select id="apply-division" className={SELECT_CLASS} value={divisionCode} disabled={!section} onChange={(e) => {
                  setDivisionCode(e.target.value); setGroupCode(""); setClassCode("");
                }}>
                  <option value="">{section ? "请选择大类" : "请先选择门类"}</option>
                  {divisions.map((n) => (<option key={n.code} value={n.code}>{n.code} · {n.nameZh}</option>))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-500">中类（Group）</span>
                <select id="apply-group" className={SELECT_CLASS} value={groupCode} disabled={!division} onChange={(e) => {
                  setGroupCode(e.target.value); setClassCode("");
                }}>
                  <option value="">{division ? "请选择中类" : "请先选择大类"}</option>
                  {groups.map((n) => (<option key={n.code} value={n.code}>{n.code} · {n.nameZh}</option>))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-500">小类（Class，代理行业）</span>
                <select id="apply-class" className={SELECT_CLASS} value={classCode} disabled={!group} onChange={(e) => setClassCode(e.target.value)}>
                  <option value="">{group ? "请选择小类" : "请先选择中类"}</option>
                  {classes.map((n) => (<option key={n.code} value={n.code}>{n.code} · {n.nameZh}</option>))}
                </select>
              </label>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-slate-200 p-4" style={{ background: canSubmit ? "#f0fdfa" : "#f8fafc" }}>
            <div className="text-[11px] font-bold tracking-[.08em] text-slate-400">申请代理板块</div>
            <div className="mt-1.5 text-xl font-black text-slate-900">
              {canSubmit ? `${country?.name} · ${industry?.nameZh}` : "选择国家和行业后自动生成"}
            </div>
            {selectedPath.length ? (
              <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] leading-5 text-slate-500">
                {selectedPath.map((n, i) => (
                  <span key={n.code} className="inline-flex items-center gap-1">
                    {i > 0 ? <ChevronRight size={11} className="text-slate-300" /> : null}
                    {n.nameZh}
                  </span>
                ))}
                <span className="ml-1 text-slate-400">· {industry?.code} {industry?.nameEn}</span>
              </div>
            ) : null}
          </div>

          {error ? (
            <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
              {needsLogin ? (
                <button type="button" onClick={goLogin} className="ml-2 font-bold underline underline-offset-2 hover:text-red-900">
                  去合作伙伴门户登录
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500">提交后待平台审核，通过后开放内容发布权限。</div>
            <button type="submit" disabled={submitting || !canSubmit} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300">
              {submitting ? "提交中…" : "提交申请"} <ArrowRight size={15} />
            </button>
          </div>
        </form>
      </section>

      <aside className="space-y-3">
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          {account ? (
            <>
              <h2 className="text-sm font-bold text-slate-900">当前账号</h2>
              <p className="mt-2 text-sm font-semibold text-slate-800">{account.name}</p>
              <p className="mt-0.5 text-xs text-slate-500">{account.org}</p>
              <a href={`${portalBase}/applications`} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
                <ListChecks size={14} /> 查看我的申请 <ArrowRight size={12} />
              </a>
            </>
          ) : (
            <>
              <h2 className="text-sm font-bold text-slate-900">已有合作伙伴账号？</h2>
              <p className="mt-2 text-xs leading-5 text-slate-500">
                不用重新注册，登录后会自动回到这里继续申请。
              </p>
              <button type="button" onClick={goLogin} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
                去合作伙伴门户登录 <ArrowRight size={12} />
              </button>
            </>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900"><Globe2 size={15} /> 国家行业代理</h2>
          <ul className="mt-3 space-y-2 text-xs leading-5 text-slate-600">
            <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-teal-600" /> 按「国家 / 地区 + ISIC 小类」认领，同一个国家的一个行业只设一个代理。</li>
            <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-teal-600" /> 同一国家的不同行业可以由不同代理负责。</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900"><ShieldCheck size={15} /> 审核与权限</h2>
          <ul className="mt-3 space-y-2 text-xs leading-5 text-slate-600">
            <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-teal-600" /> 提交后为「待审核」，平台审核通过后生效。</li>
            <li className="flex gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-teal-600" /> 通过后可在合作伙伴门户发布采购需求；退回会显示原因。</li>
          </ul>
        </section>

        <Link href="/partners/countries" className="inline-flex items-center gap-1.5 px-1 text-xs font-semibold text-slate-500 hover:text-teal-700">
          <ArrowLeft size={13} /> 返回国家代理名录
        </Link>
      </aside>
    </div>
  );
}
