/**
 * 资格条件 Tab 内容
 * Qualification Tab Content
 *
 * @module features/procurement/components/NoticeDetail/QualificationTab
 * @description 三段结构：强制项 / 评分项 / 加分项。
 *              数据来自 `notice.requirements`（服务端读 notice_requirement_items 最新版本），
 *              按 importance 分组后逐条展开；每组恒显示（空组标「暂无」，结构不塌）。
 *              不再展示源站的三段原文块——原文作为每条要求的 rawText 折叠在条目内。
 *              未解锁时展示解锁提示。
 */
import { ShieldCheck, FileCheck, Lock, AlertCircle, CheckCircle2 } from "lucide-react";
import { useLocale } from "@/core/i18n";
import type { NoticeDetailItem, NoticeRequirementItem } from "../../types";

interface QualificationTabProps {
  notice: NoticeDetailItem;
  /** 是否已解锁核心信息 */
  coreAccessible: boolean;
  /** 资格条件独立权益（qualification_access）是否放行；缺省回退 coreAccessible */
  qualificationAccessible?: boolean;
  /** 是否 VIP（影响锁定提示文案） */
  isVip?: boolean;
}

/** 注册等级配置（文案走 i18n，未知等级回退显示原始值） */
const REG_LEVEL_CONFIG: Record<string, { labelKey?: string; label?: string; color: string; border: string; bg: string; guidanceKey?: string }> = {
  basic: {
    labelKey: "detail_regLevelBasic",
    color: "text-slate-700",
    border: "border-slate-200",
    bg: "bg-slate-50",
    guidanceKey: "detail_regLevelBasicGuide",
  },
  l1: {
    labelKey: "detail_regLevelL1",
    color: "text-teal-700",
    border: "border-teal-200",
    bg: "bg-teal-50",
    guidanceKey: "detail_regLevelL1Guide",
  },
  l2: {
    labelKey: "detail_regLevelL2",
    color: "text-blue-700",
    border: "border-blue-200",
    bg: "bg-blue-50",
    guidanceKey: "detail_regLevelL2Guide",
  },
  l3: {
    labelKey: "detail_regLevelL3",
    color: "text-amber-700",
    border: "border-amber-200",
    bg: "bg-amber-50",
    guidanceKey: "detail_regLevelL3Guide",
  },
};

function getLevelConfig(level?: string) {
  if (!level) return null;
  const normalized = level.toLowerCase().replace(/\s+/g, "");
  if (normalized.includes("basic") || normalized === "基础") return REG_LEVEL_CONFIG.basic;
  if (normalized.includes("l1") || normalized.includes("level1")) return REG_LEVEL_CONFIG.l1;
  if (normalized.includes("l2") || normalized.includes("level2")) return REG_LEVEL_CONFIG.l2;
  if (normalized.includes("l3") || normalized.includes("level3")) return REG_LEVEL_CONFIG.l3;
  return {
    label: level,
    color: "text-slate-700",
    border: "border-slate-200",
    bg: "bg-slate-50",
  };
}

/** 要求类型 → i18n 键（与 notice_requirement_items.requirement_type 同值域） */
const REQUIREMENT_TYPE_KEYS: Record<string, string> = {
  certification: "detail_reqType_certification",
  experience: "detail_reqType_experience",
  financial: "detail_reqType_financial",
  personnel: "detail_reqType_personnel",
  localization: "detail_reqType_localization",
  registration: "detail_reqType_registration",
  technical: "detail_reqType_technical",
  commercial: "detail_reqType_commercial",
  delivery: "detail_reqType_delivery",
  submission: "detail_reqType_submission",
  bond: "detail_reqType_bond",
  language: "detail_reqType_language",
  warranty: "detail_reqType_warranty",
  other: "detail_reqType_other",
};

/** 三个分组：强制项 / 评分项 / 加分项（importance 值域）；文案走 i18n，chip 是纯样式 */
const IMPORTANCE_GROUPS: Array<{ key: string; labelKey: string; hintKey: string; chip: string; emptyKey: string }> = [
  {
    key: "mandatory",
    labelKey: "detail_reqGroupMandatory",
    hintKey: "detail_reqGroupMandatoryHint",
    chip: "bg-rose-50 text-rose-700 border-rose-200",
    emptyKey: "detail_reqGroupMandatoryEmpty",
  },
  {
    key: "scored",
    labelKey: "detail_reqGroupScored",
    hintKey: "detail_reqGroupScoredHint",
    chip: "bg-amber-50 text-amber-700 border-amber-200",
    emptyKey: "detail_reqGroupScoredEmpty",
  },
  {
    key: "preferred",
    labelKey: "detail_reqGroupPreferred",
    hintKey: "detail_reqGroupPreferredHint",
    chip: "bg-slate-50 text-slate-600 border-slate-200",
    emptyKey: "detail_reqGroupPreferredEmpty",
  },
];

/** 置信度低于该值时提示「待核验」 */
const LOW_CONFIDENCE = 0.6;

/** 单条要求：标题 + 类型 + 置信度提示 + 原文折叠 */
function RequirementRow({ item }: { item: NoticeRequirementItem }) {
  const { t } = useLocale();
  const typeKey = REQUIREMENT_TYPE_KEYS[item.type];
  const typeLabel = typeKey ? t(typeKey) : item.type;
  const lowConfidence = typeof item.confidence === "number" && item.confidence > 0 && item.confidence < LOW_CONFIDENCE;
  const hasRaw = !!item.rawText && item.rawText.trim().length > 0 && item.rawText.trim() !== item.title.trim();
  return (
    <li className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-slate-100 px-1 text-[11px] font-bold text-slate-500">
          {item.seq}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-800 leading-6 break-words">{item.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
              {typeLabel}
            </span>
            {lowConfidence && (
              <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
                <AlertCircle className="w-3 h-3" />
                {t("detail_reqVerify")}
              </span>
            )}
          </div>
          {hasRaw && (
            <details className="mt-1.5">
              <summary className="cursor-pointer text-[11px] font-medium text-slate-400 hover:text-slate-600 select-none">
                {t("detail_reqViewOriginal")}
              </summary>
              <p className="mt-1 rounded bg-slate-50 p-2 text-xs text-slate-500 leading-6 whitespace-pre-line break-words">
                {item.rawText}
              </p>
            </details>
          )}
        </div>
      </div>
    </li>
  );
}

export function QualificationTab({ notice, coreAccessible, qualificationAccessible, isVip }: QualificationTabProps) {
  const { t } = useLocale();
  const accessible = qualificationAccessible ?? coreAccessible;

  const requirements = notice.requirements ?? [];
  const hasRequirements = requirements.length > 0;
  const levelConfig = getLevelConfig(notice.registrationLevel ?? undefined);

  // ── 未解锁 ──
  if (!accessible) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5">
        <div className="flex items-center gap-2 mb-3">
          <Lock className="w-4 h-4 text-amber-600" />
          <h3 className="text-sm font-extrabold text-amber-800">
            {t("detail_tabQualification") || "资格条件"} — {t("detail_memberExclusive") || "会员专享"}
          </h3>
        </div>
        <p className="text-xs text-amber-700 mb-3">
          {t("detail_qualLockedIntro") || "解锁后可查看本公告的完整资格要求，包括："}
        </p>
        <ul className="space-y-1.5 mb-4">
          {IMPORTANCE_GROUPS.map((group) => (
            <li key={group.key} className="flex items-center gap-2 text-xs text-amber-700">
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              {t(group.labelKey)}（{t(group.hintKey)}）
            </li>
          ))}
        </ul>
        {isVip ? (
          <p className="text-xs font-bold text-amber-800 bg-amber-100/60 rounded-lg px-3 py-2 text-center">
            {t("detail_qualVipHint") || "您已是会员，解锁本公告后即可查看全部资格条件"}
          </p>
        ) : (
          <p className="text-xs text-amber-600 bg-amber-100/40 rounded-lg px-3 py-2 text-center">
            {t("detail_qualUpgradeHint") || "购买会员并解锁本公告即可查看完整资格条件"}
          </p>
        )}
      </section>
    );
  }

  const header = (
    <div className="flex items-center justify-between">
      <h3 className="text-base font-extrabold text-slate-900">
        {t("detail_tabQualification") || "资格条件"}
      </h3>
      {levelConfig && (
        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-bold ${levelConfig.bg} ${levelConfig.color} ${levelConfig.border}`}>
          <ShieldCheck className="w-3.5 h-3.5" />
          {levelConfig.labelKey ? t(levelConfig.labelKey) : levelConfig.label}
        </span>
      )}
    </div>
  );

  const guidance = levelConfig?.guidanceKey ? (
    <div className={`rounded-xl border ${levelConfig.border} ${levelConfig.bg} px-4 py-3`}>
      <p className="text-xs font-bold text-slate-700 leading-6">
        <ShieldCheck className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
        {t(levelConfig.guidanceKey)}
      </p>
    </div>
  ) : null;

  // ── 无结构化要求：三组占位（结构完整、内容待抽取）──
  if (!hasRequirements) {
    return (
      <section className="space-y-4">
        {header}
        {guidance}
        <div className="space-y-3">
          {IMPORTANCE_GROUPS.map((group) => (
            <div key={group.key} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-1.5 flex items-center gap-2">
                <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-bold ${group.chip}`}>
                  {t(group.labelKey)}
                </span>
                <span className="text-[11px] text-slate-400">{t(group.hintKey)}</span>
              </div>
              <p className="pl-1 text-[11px] text-slate-400">{t(group.emptyKey)}</p>
            </div>
          ))}
        </div>
        <p className="text-2xs text-slate-400">{t("detail_reqNotExtracted")}</p>
      </section>
    );
  }

  // ── 三组展开 ──
  return (
    <section className="space-y-4">
      {header}
      {guidance}
      <div className="space-y-3">
        {IMPORTANCE_GROUPS.map((group) => {
          const rows = requirements.filter((i) => i.importance === group.key);
          return (
            <section key={group.key} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-bold ${group.chip}`}>
                  <FileCheck className="w-3 h-3 mr-1" />
                  {t(group.labelKey)} · {rows.length}
                </span>
                <span className="text-[11px] text-slate-400">{t(group.hintKey)}</span>
              </div>
              {rows.length === 0 ? (
                <p className="pl-1 text-[11px] text-slate-400">{t(group.emptyKey)}</p>
              ) : (
                <ul className="space-y-1.5">
                  {rows.map((item) => (
                    <RequirementRow key={`${group.key}-${item.seq}`} item={item} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
