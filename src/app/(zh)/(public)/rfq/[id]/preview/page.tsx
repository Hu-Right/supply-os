import type { Metadata } from "next";
import PageClient from "./page-client";

export const metadata: Metadata = {
  title: "供应商视角预览",
  description: "发布前预览供应商看到的采购需求内容。",
  robots: { index: false, follow: false },
};

export default function RfqPreviewPage() {
  return <PageClient />;
}
