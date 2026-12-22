import type { Metadata } from "next";
import { NoticePackOrdersPage } from "@/features/notice-pack/NoticePackOrdersPage";

export const metadata: Metadata = {
  title: "我的资料包",
  description: "查看单篇公告资料包进度与已交付文档。",
  robots: { index: false, follow: false },
};

export default function NoticePacksPage() {
  return <NoticePackOrdersPage />;
}
