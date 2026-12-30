"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import { usePortal } from "@/partner/components/portal-shell";
import { apiFetch } from "@/partner/lib/api-client";

export default function NoAccessPage() {
  const { me } = usePortal();

  async function logout() {
    try {
      await apiFetch("/api/partner/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    window.location.assign("/partner/login");
  }

  return (
    <div className="noaccess-page" style={{ minHeight: "auto", background: "transparent", padding: "32px 0" }}>
      <div className="noaccess-card">
        <div className="noaccess-ic"><Lock size={24} /></div>
        <h1>当前账号暂无可用权限</h1>
        <p className="noaccess-hello">
          您已登录为 <strong>{me.account.name}</strong>（{me.account.email || me.account.phone}）。
        </p>
        <p className="noaccess-desc">
          这个账号还没有开通渠道或国家代理权限。你可以先申请国家代理，平台审核通过后就能发布内容。
        </p>
        <div className="noaccess-actions">
          <Link href="/partner/apply" className="btn btn-primary">申请国家代理</Link>
          <button type="button" className="btn btn-secondary" onClick={() => void logout()}>退出登录</button>
        </div>
        <div className="noaccess-note">
          如果想开通渠道权限或有其他问题，请联系云境合作伙伴经理。
        </div>
      </div>
    </div>
  );
}
