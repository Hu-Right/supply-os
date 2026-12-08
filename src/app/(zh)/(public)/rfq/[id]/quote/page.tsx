import type { Metadata } from "next";

import PageClient from "./page-client";

export const metadata: Metadata = {
  title: "供应商报价",
  description: "对平台自发布采购需求按标包提交报价。",
  robots: { index: false, follow: false },
};

export default function RfqQuotePage() {
  return <PageClient />;
}
