"use client";

/**
 * RFQ 发布向导（壳）
 *
 * @module features/procurement-demand/ProcurementWizard
 * @description 状态与副作用在 `use-wizard-scope.ts`，六步渲染在 `WizardSteps.tsx`；
 *              本文件只做组合，避免状态与 JSX 继续堆在同一个组件里。
 */
import { useWizardScope } from "./use-wizard-scope";
import { WizardSteps } from "./WizardSteps";
import type { WizardBoardContext } from "./wizard-model";

export function ProcurementWizard(props: {
  editId?: number;
  onSubmitted?: (projectId?: number) => void;
  /** 国家行业代理发布：同一套主站向导，国家/地区由板块预填 */
  board?: WizardBoardContext;
}) {
  const scope = useWizardScope(props);
  return <WizardSteps scope={scope} />;
}
