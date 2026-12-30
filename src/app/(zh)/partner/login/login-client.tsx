"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Globe2, Lock, ShieldCheck } from "lucide-react";

function maskPhone(phone: string): string {
  return phone.replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2");
}

export function LoginClient({ next }: { next?: string | null }) {
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  function startCooldown(seconds: number) {
    setCooldown(seconds);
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

  async function sendCode(e?: FormEvent) {
    if (e) e.preventDefault();
    const p = phone.replace(/\D/g, "");
    if (!/^1[3-9]\d{9}$/.test(p)) {
      setError("请输入正确的 11 位手机号");
      return;
    }
    setSending(true);
    setError("");
    try {
      const res = await fetch("/api/partner/auth/send-code", {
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
      setStep("code");
      setCode(data.devCode || "");
      setInfo(data.devCode ? "本地 mock 模式：验证码已自动填入（没有发送短信）。" : "验证码已发送，请查收短信。");
      startCooldown(60);
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setSending(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    const p = phone.replace(/\D/g, "");
    const c = code.trim();
    if (!/^\d{6}$/.test(c)) {
      setError("请输入 6 位验证码");
      return;
    }
    setVerifying(true);
    setError("");
    try {
      const res = await fetch("/api/partner/auth/verify-code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: p, code: c }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; redirect?: string; error?: { message?: string } } | null;
      if (!res.ok || !data?.ok || !data?.redirect) {
        setError(data?.error?.message || "登录失败，请稍后再试");
        return;
      }
      window.location.assign(next || data.redirect);
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setVerifying(false);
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
          <div className="auth-kicker">仅限邀请的工作区</div>
          <h1>一个入口，管理您的渠道与采购需求。</h1>
          <p>云境合作伙伴门户是渠道商与国家代理的工作区：发布采购需求、查看邀请注册数据，都在这里。</p>
          <ul className="auth-points">
            <li>
              <span className="pt-ic"><Lock size={14} /></span>{" "}
              已开通的合作伙伴，使用绑定手机号登录
            </li>
            <li>
              <span className="pt-ic"><ShieldCheck size={14} /></span>{" "}
              短信验证码登录，安全便捷
            </li>
            <li>
              <span className="pt-ic"><Globe2 size={14} /></span>{" "}
              触达 200+ 市场的供应商
            </li>
          </ul>
        </div>
      </div>

      <div className="auth-right">
        <div className="auth-card">
          <h2>登录</h2>
          <p className="auth-sub">
            {step === "phone"
              ? "使用已开通合作伙伴账号的手机号登录，我们会向该手机号发送短信验证码。"
              : `验证码已发送至 ${maskPhone(phone.replace(/\D/g, ""))}，10 分钟内有效。`}
          </p>

          {step === "phone" ? (
            <form className="auth-form" onSubmit={sendCode} noValidate>
              <div className={"field" + (error ? " invalid" : "")}>
                <label htmlFor="signin-phone">手机号</label>
                <input
                  id="signin-phone"
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  maxLength={11}
                  className="inp"
                  placeholder="请输入已开通合作伙伴的手机号"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 11))}
                />
                {error ? <div className="err">{error}</div> : null}
              </div>
              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={sending}>
                {sending ? "发送中…" : "获取验证码"} <ArrowRight size={16} />
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={verify} noValidate>
              <div className={"field" + (error ? " invalid" : "")}>
                <label htmlFor="signin-code">短信验证码</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    id="signin-code"
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    className="inp"
                    placeholder="请输入 6 位验证码"
                    value={code}
                    autoFocus
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={cooldown > 0 || sending}
                    onClick={() => void sendCode()}
                    style={{ flex: "0 0 auto", minWidth: 108 }}
                  >
                    {cooldown > 0 ? `${cooldown}s 后重发` : "重新发送"}
                  </button>
                </div>
                {error ? <div className="err">{error}</div> : null}
                {info ? <div className="field-hint">{info}</div> : null}
              </div>
              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={verifying}>
                {verifying ? "登录中…" : "登录"} <ArrowRight size={16} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-block"
                style={{ marginTop: 8 }}
                onClick={() => {
                  setStep("phone");
                  setCode("");
                  setError("");
                  setInfo("");
                }}
              >
                换一个手机号
              </button>
            </form>
          )}

          <div className="auth-foot">
            还没有账号？<Link href={next ? `/partner/join?next=${encodeURIComponent(next)}` : "/partner/join"} className="link">申请入驻</Link>。渠道商请直接使用已登记的手机号登录。
          </div>
        </div>
      </div>
    </div>
  );
}
