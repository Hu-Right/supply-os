"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { ArrowRight, Building2, ShieldCheck } from "lucide-react";
import { safeNextPath } from "@/partner/lib/safe-next";

export default function JoinPage() {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [org, setOrg] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [next, setNext] = useState<string | null>(null);

  useEffect(() => {
    setNext(safeNextPath(new URLSearchParams(window.location.search).get("next")));
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  function startCooldown() {
    setCooldown(60);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setCooldown((v) => {
        if (v <= 1) {
          if (timerRef.current) clearInterval(timerRef.current);
          timerRef.current = null;
          return 0;
        }
        return v - 1;
      });
    }, 1000);
  }

  async function sendCode() {
    const p = phone.replace(/\D/g, "");
    if (!/^1[3-9]\d{9}$/.test(p)) {
      setError("请输入正确的 11 位手机号");
      return;
    }
    setSending(true);
    setError("");
    try {
      const res = await fetch("/api/partner/auth/signup-code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: p }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        devCode?: string;
        error?: { message?: string };
      } | null;
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || "验证码发送失败，请稍后再试");
        return;
      }
      setCode(data.devCode || "");
      setInfo(data.devCode ? "本地 mock 模式：验证码已自动填入（没有发送短信）。" : "验证码已发送，请查收短信。");
      startCooldown();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setSending(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const p = phone.replace(/\D/g, "");
    if (!/^1[3-9]\d{9}$/.test(p)) return setError("请输入正确的 11 位手机号");
    if (!/^\d{6}$/.test(code.trim())) return setError("请输入 6 位验证码");
    if (name.trim().length < 2) return setError("请填写真实姓名");
    if (org.trim().length < 2) return setError("请填写所在机构或单位名称");
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/partner/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: p, code: code.trim(), name: name.trim(), org: org.trim(), email: email.trim() }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; redirect?: string; error?: { message?: string } } | null;
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || "申请入驻失败，请稍后再试");
        return;
      }
      window.location.assign(next || data.redirect || "/partner/apply");
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-left">
        <div className="auth-brand">
          <span className="brand-mark">
            <img src="/logo.png" alt="" />
          </span>
          <span>
            <span className="brand-cn">云境</span>
            <span className="brand-sub">合作伙伴门户</span>
          </span>
        </div>
        <div className="auth-hero">
          <div className="auth-kicker">申请入驻</div>
          <h1>成为云境国家代理。</h1>
          <p>申请负责一个国家或地区的招标信息发布。平台审核通过后，你可以在该国板块发布采购需求，触达全球供应商。</p>
          <ul className="auth-points">
            <li><span className="pt-ic"><Building2 size={14} /></span>{" "}选择国家，申请成为该国代理，负责该国的招标信息发布</li>
            <li><span className="pt-ic"><ShieldCheck size={14} /></span>{" "}平台审核通过后开放「内容发布」菜单</li>
          </ul>
        </div>
      </div>

      <div className="auth-right">
        <div className="auth-card">
          <h2>申请入驻</h2>
          <p className="auth-sub">用手机号注册入驻账号。提交后，下一步填写想负责的发布板块。</p>
          <form className="auth-form" onSubmit={submit} noValidate>
            <div className={"field" + (error ? " invalid" : "")}>
              <label htmlFor="join-name">姓名</label>
              <input id="join-name" className="inp" maxLength={50} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="请输入真实姓名" />
            </div>
            <div className={"field" + (error ? " invalid" : "")}>
              <label htmlFor="join-org">机构 / 单位</label>
              <input id="join-org" className="inp" maxLength={80} autoComplete="organization" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="请输入所在公司、机构或单位" />
            </div>
            <div className="field">
              <label htmlFor="join-email">邮箱（选填）</label>
              <input id="join-email" type="email" className="inp" maxLength={190} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="用于接收平台通知" />
            </div>
            <div className={"field" + (error ? " invalid" : "")}>
              <label htmlFor="join-phone">手机号</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input id="join-phone" type="tel" inputMode="numeric" autoComplete="tel" maxLength={11} className="inp" placeholder="请输入 11 位手机号" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 11))} />
                <button type="button" className="btn btn-secondary" onClick={() => void sendCode()} disabled={sending || cooldown > 0} style={{ flex: "0 0 auto", minWidth: 106 }}>
                  {sending ? "发送中…" : cooldown > 0 ? `${cooldown}s 后重发` : "获取验证码"}
                </button>
              </div>
            </div>
            <div className={"field" + (error ? " invalid" : "")}>
              <label htmlFor="join-code">短信验证码</label>
              <input id="join-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="inp" placeholder="请输入 6 位验证码" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
              {error ? <div className="err">{error}</div> : null}
              {info ? <div className="field-hint">{info}</div> : null}
            </div>
            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={submitting}>
              {submitting ? "提交中…" : "提交入驻申请"} <ArrowRight size={16} />
            </button>
          </form>
          <div className="auth-foot" style={{ textAlign: "center" }}>
            已有账号？<Link href={next ? `/partner/login?next=${encodeURIComponent(next)}` : "/partner/login"} className="link">返回登录</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
