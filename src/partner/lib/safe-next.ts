/**
 * 登录 / 入驻完成后允许回到的页面路径。
 * - 站内相对路径：只接受单个 "/" 开头的站内路径，拒绝协议相对地址、反斜杠和登录页自身。
 * - 主站绝对地址：仅允许 MAIN_SITE_URL / NEXT_PUBLIC_MAIN_SITE_URL 配置的主站 origin（开发默认 localhost:3000）。
 *   主站把国家行业代理申请页搬回主站后，未登录时仍到子站做手机验证码登录，登录完成后回到主站申请页。
 */
function mainSiteOrigins(): string[] {
  const candidates = [process.env.NEXT_PUBLIC_MAIN_SITE_URL, process.env.MAIN_SITE_URL, "http://localhost:3000"];
  const out: string[] = [];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      out.push(new URL(raw).origin);
    } catch {
      // ignore invalid config
    }
  }
  return out;
}

export function safeNextPath(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;

  if (text.startsWith("/") && !text.startsWith("//") && !text.includes("\\")) {
    try {
      const url = new URL(text, "http://portal.local");
      if (url.origin !== "http://portal.local") return null;
      if (url.pathname === "/partner/login" || url.pathname === "/partner/join") return null;
      return url.pathname + url.search + url.hash;
    } catch {
      return null;
    }
  }

  try {
    const url = new URL(text);
    if ((url.protocol === "http:" || url.protocol === "https:") && mainSiteOrigins().includes(url.origin) && !url.pathname.startsWith("//")) {
      return url.toString();
    }
  } catch {
    // not an absolute URL
  }
  return null;
}
