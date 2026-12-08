import type { Metadata } from "next";
import PageClient from "./page-client";

export const metadata: Metadata = {
  title: "我的报价",
  robots: { index: false, follow: false },
};

export default function MyQuotesPage() {
  return <PageClient />;
}
