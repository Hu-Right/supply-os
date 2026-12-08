"use client";

/**
 * /rfq/[id]/preview — 供应商视角预览
 *
 * @module app/(public)/rfq/[id]/preview/page-client
 * @description 直接复用公开详情组件，保证预览和供应商实际看到的公告页一致。
 */
import { RfqDetailContent } from "../page-client";

export default function RfqPreviewPageClient() {
  return <RfqDetailContent preview />;
}
