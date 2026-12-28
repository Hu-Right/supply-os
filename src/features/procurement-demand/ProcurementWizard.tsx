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
import type { AgentBoardContext } from "./wizard-model";

export function ProcurementWizard(props: {
  editId?: number;
  onSubmitted?: (projectId?: number) => void;
  /** 国家行业代理模式：同一个向导，仅交付国家由板块预填并锁定 */
  agentBoard?: AgentBoardContext;
}) {
  const scope = useWizardScope(props);
  return <WizardSteps scope={scope} />;
}
