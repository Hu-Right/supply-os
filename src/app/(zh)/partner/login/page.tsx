import { redirect } from "next/navigation";
import { landingPath } from "@/partner/lib/format";
import { safeNextPath } from "@/partner/lib/safe-next";
import { getSessionAccount } from "@/partner/server/auth";
import { getCapabilitiesForAccount } from "@/partner/server/queries";
import { LoginClient } from "./login-client";

export const dynamic = "force-dynamic";

export const metadata = { title: "登录 · 云境合作伙伴门户" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNextPath((await searchParams).next);
  const account = await getSessionAccount();
  if (account) redirect(next || landingPath(await getCapabilitiesForAccount(account.id)));
  return <LoginClient next={next} />;
}
