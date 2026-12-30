import { redirect } from "next/navigation";
import { landingPath } from "@/partner/lib/format";
import { getSessionAccount } from "@/partner/server/auth";
import { getCapabilitiesForAccount } from "@/partner/server/queries";

export const dynamic = "force-dynamic";

export default async function Home() {
  const account = await getSessionAccount();
  if (!account) redirect("/partner/login");
  redirect(landingPath(await getCapabilitiesForAccount(account.id)));
}
