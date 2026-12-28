import type { Metadata } from "next";
import PageClient from "./page-client";

export const metadata: Metadata = {
  title: "中标公示",
  description: "平台招标采购的定标结果公开公示。",
};

export default function RfqAwardResultPage() {
  return <PageClient />;
}
