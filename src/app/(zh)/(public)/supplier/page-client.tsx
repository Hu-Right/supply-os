"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { ErrorBoundary, PageErrorFallback } from "@/shared/ui";
import type { SupplierPageInitial } from "@/features/supplier/pages/SupplierPage";

const SupplierPage = dynamic(
  () => import("@/features/supplier").then(m => (m as any).default || m.SupplierPage),
) as ComponentType<{ initial?: SupplierPageInitial }>;

export default function PageClient({ initial }: { initial?: SupplierPageInitial }) {
  return (
    <ErrorBoundary fallback={<PageErrorFallback />}>
      <SupplierPage initial={initial} />
    </ErrorBoundary>
  );
}
