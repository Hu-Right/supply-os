"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { ErrorBoundary, PageErrorFallback } from "@/shared/ui";
import type { BeltDirectoryInitial } from "@/features/industry-belt";

const BeltDirectoryPage = dynamic(
  () => import("@/features/industry-belt").then(m => (m as any).default || m.BeltDirectoryPage),
) as ComponentType<{ initial?: BeltDirectoryInitial }>;

export default function PageClient({ initial }: { initial?: BeltDirectoryInitial }) {
  return (
    <ErrorBoundary fallback={<PageErrorFallback />}>
      <BeltDirectoryPage initial={initial} />
    </ErrorBoundary>
  );
}
