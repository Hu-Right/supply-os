import { NextResponse } from "next/server";
import { UNAUTHENTICATED } from "@/partner/server/api";
import { getSessionAccount } from "@/partner/server/auth";
import { getMe } from "@/partner/server/queries";

export async function GET() {
  const account = await getSessionAccount();
  if (!account) return UNAUTHENTICATED();
  return NextResponse.json(await getMe(account));
}
