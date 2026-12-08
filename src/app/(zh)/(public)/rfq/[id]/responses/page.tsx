import type { Metadata } from "next";
import PageClient from "./page-client";

export const metadata: Metadata = {
  title: "供应商响应",
  description: "查看平台采购需求的供应商报价与比价。",
  robots: { index: false, follow: false },
};

export default function BuyerResponsesPage() {
  return <PageClient />;
}
