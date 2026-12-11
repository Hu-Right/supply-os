"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { ErrorBoundary, PageErrorFallback } from "@/shared/ui";
import type { BeltDetailInitial } from "@/features/industry-belt";

const BeltDetailPage = dynamic(
  () => import("@/features/industry-belt").then(m => (m as any).default || m.BeltDetailPage),
) as ComponentType<{ initial: BeltDetailInitial }>;

export default function PageClient({ initial }: { initial: BeltDetailInitial }) {
  return (
    <ErrorBoundary fallback={<PageErrorFallback />}>
      <BeltDetailPage initial={initial} />
    </ErrorBoundary>
  );
}
