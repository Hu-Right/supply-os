import type { Metadata } from "next";
import { OpsNoticePacksPage } from "@/features/notice-pack/OpsNoticePacksPage";

export const metadata: Metadata = {
  title: "单篇资料包 · 客服工单",
  robots: { index: false, follow: false },
};

export default function OpsNoticePacksRoute() {
  return <OpsNoticePacksPage />;
}
