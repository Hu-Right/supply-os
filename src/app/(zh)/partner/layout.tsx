import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./partner.css";
import { ToastProvider } from "@/partner/components/toast";

export const metadata: Metadata = {
  title: "合作伙伴工作区 · 云境",
  description: "云境合作伙伴工作区 — 板块发布方与渠道商的工作台",
};

export default function PartnerLayout({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <div id="partner-root">{children}</div>
    </ToastProvider>
  );
}
