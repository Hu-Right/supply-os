"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Building2,
  ClipboardList,
  FilePlus2,
  FileText,
  LayoutGrid,
  LogOut,
  Menu,
  Plus,
  Share2,
  Users,
} from "lucide-react";
import { ApiRequestError, apiFetch } from "@/partner/lib/api-client";
import { capsLabel, landingPath } from "@/partner/lib/format";
import type { Me } from "@/partner/lib/types";
import { FullPageLoading } from "./loading";

interface PortalContextValue {
  me: Me;
  refreshMe: () => Promise<Me | null>;
}

const PortalContext = createContext<PortalContextValue | null>(null);

export function usePortal(): PortalContextValue {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error("usePortal must be used inside PortalShell");
  return ctx;
}

function FlagBR({ w = 24 }: { w?: number }) {
  return (
    <svg className="flag" width={w} height={Math.round(w * 0.7)} viewBox="0 0 60 42" role="img" aria-label="巴西">
      <rect width="60" height="42" fill="#009C3B" />
      <path d="M30 4 55 21 30 38 5 21Z" fill="#FFDF00" />
      <circle cx="30" cy="21" r="8.5" fill="#002776" />
      <path d="M21.6 19.5c5.6 2.8 11.3 2.8 16.8 0" stroke="#fff" strokeWidth="1.6" fill="none" />
    </svg>
  );
}

export function PortalShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const [me, setMe] = useState<Me | null>(null);
  const [meError, setMeError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const loadMe = useCallback(async (): Promise<Me | null> => {
    try {
      const m = await apiFetch<Me>("/api/partner/me");
      setMe(m);
      setMeError("");
      return m;
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        const here = typeof window !== "undefined" ? window.location.pathname + window.location.search : "/";
        router.replace(`/partner/login?next=${encodeURIComponent(here)}`);
        return null;
      }
      setMeError(err instanceof Error ? err.message : "加载失败");
      return null;
    }
  }, [router]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // 只是前端体验兜底；真正的权限边界在 /api/partner/* 的数据库校验。
  useEffect(() => {
    if (!me) return;
    const path = pathname.replace(/\/+$/, "") || "/";
    const caps = me.capabilities;
    const needsPublish = path === "/partner/overview" || path === "/partner/board" || path === "/partner/needs" || path.startsWith("/partner/needs/");
    const needsChannel = path === "/partner/channel" || path === "/partner/channel/users";
    const canOnboard = path === "/partner/apply" || path === "/partner/applications";

    if (canOnboard) return;
    if (caps.length === 0) {
      if (path !== "/partner/no-access") router.replace("/partner/no-access");
      return;
    }
    if (path === "/partner/no-access") {
      router.replace(landingPath(caps));
      return;
    }
    if (needsPublish && !caps.includes("publish")) router.replace(landingPath(caps));
    if (needsChannel && !caps.includes("channel")) router.replace(landingPath(caps));
  }, [me, pathname, router]);

  const ctx = useMemo<PortalContextValue | null>(
    () => (me ? { me, refreshMe: loadMe } : null),
    [me, loadMe]
  );

  if (!me) {
    return meError ? (
      <div className="full-loading">
        <div className="loading-block" style={{ flexDirection: "column" }}>
          <span>{meError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadMe()}>
            重试
          </button>
        </div>
      </div>
    ) : (
      <FullPageLoading label="正在进入合作伙伴门户…" />
    );
  }

  const path = pathname.replace(/\/+$/, "") || "/";
  const caps = me.capabilities;
  const canPublish = caps.includes("publish");
  const canChannel = caps.includes("channel");
  const firstBoard = me.boards[0] || null;

  const needsPublish = path === "/partner/overview" || path === "/partner/board" || path === "/partner/needs" || path.startsWith("/partner/needs/");
  const needsChannel = path === "/partner/channel" || path === "/partner/channel/users";
  const canOnboard = path === "/partner/apply" || path === "/partner/applications";
  const noAccess = path === "/partner/no-access";
  const allowed = canOnboard
    ? true
    : noAccess
      ? caps.length === 0
      : caps.length > 0 &&
        (!needsPublish || canPublish) &&
        (!needsChannel || canChannel);

  const active = path === "/partner/overview" ? "overview"
    : path === "/partner/board" ? "board"
    : path === "/partner/needs" || path.startsWith("/partner/needs/") ? "needs"
    : path === "/partner/channel" ? "channel"
    : path === "/partner/channel/users" ? "channelUsers"
    : path === "/partner/apply" ? "apply"
    : path === "/partner/applications" ? "applications"
    : "";

  const crumb =
    path === "/partner/overview" ? (<><span>工作区</span><span className="sep">/</span><b>概览</b></>) :
    path === "/partner/board" ? (<><span>工作区</span><span className="sep">/</span><b>板块资料</b></>) :
    path === "/partner/needs" ? (<><span>工作区</span><span className="sep">/</span><b>采购需求</b></>) :
    path === "/partner/needs/new" ? (<><span>工作区</span><span className="sep">/</span><b>发布需求</b></>) :
    path.startsWith("/partner/needs/") ? (<><Link href="/partner/needs" style={{ color: "var(--muted)" }}>采购需求</Link><span className="sep">/</span><b>需求详情</b></>) :
    path === "/partner/channel" ? (<><span>工作区</span><span className="sep">/</span><b>我的渠道</b></>) :
    path === "/partner/channel/users" ? (<><Link href="/partner/channel" style={{ color: "var(--muted)" }}>我的渠道</Link><span className="sep">/</span><b>注册用户</b></>) :
    path === "/partner/apply" ? (<><span>国家代理</span><span className="sep">/</span><b>申请国家代理</b></>) :
    path === "/partner/applications" ? (<><span>国家代理</span><span className="sep">/</span><b>我的申请</b></>) :
    (<><span>工作区</span><span className="sep">/</span><b>暂无权限</b></>);

  async function logout() {
    try {
      await apiFetch("/api/partner/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    window.location.assign("/partner/login");
  }

  if (!allowed) {
    return <FullPageLoading label="正在跳转…" />;
  }

  const contact = me.account.email || me.account.phone;

  return (
    <PortalContext.Provider value={ctx}>
      <div className="shell">
        <aside className={"sidebar" + (sidebarOpen ? " open" : "")} aria-label="主导航">
          <Link className="brand" href={landingPath(caps)} aria-label="云境合作伙伴门户首页">
            <span className="brand-mark">
              <img src="/logo.png" alt="" />
            </span>
            <span>
              <span className="brand-cn">云境</span>
              <span className="brand-sub">合作伙伴门户</span>
            </span>
          </Link>

          {canPublish && firstBoard ? (
            <div className="side-board">
              <div className="side-board-label">我的板块</div>
              <div className="side-board-top">
                <FlagBR w={24} />
                <span className="side-board-name">{firstBoard.countryName}</span>
              </div>
              <div className="side-board-sector">{firstBoard.name}</div>
            </div>
          ) : null}

          {canChannel && me.channel ? (
            <div className="side-board side-channel">
              <div className="side-board-label">我的邀请码</div>
              <div className="side-channel-code">{me.channel.code}</div>
              <div className="side-board-sector">已绑定渠道商档案</div>
            </div>
          ) : null}

          <nav className="nav">
            {canPublish ? (
              <>
                <div className="nav-label">内容发布</div>
                <Link className={"nav-item" + (active === "overview" ? " active" : "")} href="/partner/overview">
                  <LayoutGrid size={18} />概览
                </Link>
                <Link className={"nav-item" + (active === "needs" ? " active" : "")} href="/partner/needs">
                  <FileText size={18} />采购需求
                </Link>
                <Link className={"nav-item" + (active === "board" ? " active" : "")} href="/partner/board">
                  <Building2 size={18} />板块资料
                </Link>
                <Link className="btn btn-primary publish-cta" href="/partner/needs/new">
                  <Plus size={17} />发布需求
                </Link>
              </>
            ) : null}
            {canChannel ? (
              <>
                <div className={"nav-label" + (canPublish ? " nav-label-gap" : "")}>渠道</div>
                <Link className={"nav-item" + (active === "channel" ? " active" : "")} href="/partner/channel">
                  <Share2 size={18} />我的渠道
                </Link>
                <Link className={"nav-item" + (active === "channelUsers" ? " active" : "")} href="/partner/channel/users">
                  <Users size={18} />注册用户
                </Link>
              </>
            ) : null}
            <div className={"nav-label" + (canPublish || canChannel ? " nav-label-gap" : "")}>国家代理</div>
            <Link className={"nav-item" + (active === "apply" ? " active" : "")} href="/partner/apply">
              <FilePlus2 size={18} />申请国家代理
            </Link>
            <Link className={"nav-item" + (active === "applications" ? " active" : "")} href="/partner/applications">
              <ClipboardList size={18} />我的申请
            </Link>
          </nav>

          <div className="sidebar-foot">
            <div className="who">
              <span className="avatar">{me.account.initials}</span>
              <span style={{ minWidth: 0 }}>
                <span className="who-name">{me.account.name}</span>
                <span className="who-mail">{contact}</span>
                <span className="who-role">{capsLabel(caps)}</span>
              </span>
            </div>
            <button type="button" className="signout-btn" onClick={() => void logout()}>
              <LogOut size={15} />退出登录
            </button>
          </div>
        </aside>

        <div className={"scrim" + (sidebarOpen ? " show" : "")} onClick={() => setSidebarOpen(false)} />

        <div className="main">
          <header className="topbar">
            <button type="button" className="icon-btn mobile-menu" aria-label="打开导航" onClick={() => setSidebarOpen(true)}>
              <Menu size={20} />
            </button>
            <div className="crumb">{crumb}</div>
            <div className="top-actions">
              <span className="avatar avatar-sm" title={me.account.name}>
                {me.account.initials}
              </span>
            </div>
          </header>
          <main className="content">{children}</main>
        </div>
      </div>
    </PortalContext.Provider>
  );
}
