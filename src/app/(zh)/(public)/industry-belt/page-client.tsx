"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { ErrorBoundary, PageErrorFallback } from "@/shared/ui";
import type { BeltMapInitial } from "@/features/industry-belt";

const BeltMapDirectory = dynamic(
  () => import("@/features/industry-belt").then(m => (m as any).default || m.BeltMapDirectory),
) as ComponentType<{ initial?: BeltMapInitial }>;

export default function PageClient({ initial }: { initial?: BeltMapInitial }) {
  return (
    <ErrorBoundary fallback={<PageErrorFallback />}>
      <BeltMapDirectory initial={initial} />
    </ErrorBoundary>
  );
}
