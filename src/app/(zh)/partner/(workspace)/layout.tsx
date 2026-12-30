import { redirect } from "next/navigation";
import { PortalShell } from "@/partner/components/portal-shell";
import { getSessionAccount } from "@/partner/server/auth";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  // 合作伙伴工作区使用独立的 partner_session 手机号验证码登录态；
  // 主站用户登录态不能进入这里，也不存在免登录直达页面。
  const account = await getSessionAccount();
  if (!account) redirect("/partner/login");
  return <PortalShell>{children}</PortalShell>;
}
