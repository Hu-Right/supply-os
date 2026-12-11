/**
 * 导航配置单一来源
 * Single Source of Truth for Navigation Config
 *
 * @module shared/layout/nav-tabs
 * @description 桌面导航 / 移动菜单 / 移动端顶部标签栏三处共用的导航配置。
 *              以路由 path 为唯一 key，不再有数字 id 间接层。
 *              Shared nav config consumed by the desktop nav, the mobile
 *              menu and the mobile top tab bar; the route path is the single
 *              key (no numeric-id indirection).
 */
import {
  Home, Globe, Trophy, Users, LayoutGrid, BookOpen, FileText, Puzzle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { LocaleKey } from "@/core/i18n";

export interface NavTab {
  path: string;
  labelKey: LocaleKey;
  /** 移动端标签栏短标签（缺省回退 labelKey） Mobile tab bar short label */
  shortLabelKey?: LocaleKey;
  icon: LucideIcon;
  alert?: boolean;
  highlight?: boolean;
}

export const NAV_TABS: NavTab[] = [
  { path: "/", labelKey: "navHome", shortLabelKey: "navShortHome", icon: Home, highlight: true },
  { path: "/procurement", labelKey: "navGlobalOpportunities", shortLabelKey: "navShortOpportunities", icon: Globe },
  { path: "/award-intelligence", labelKey: "navAwardIntelligence", shortLabelKey: "navShortAwardIntelligence", icon: Trophy },
  { path: "/supplier", labelKey: "navSupplierLibrary", shortLabelKey: "navShortSuppliers", icon: Users },
  // ── 2026-12-11 合并：产业集群不再独立挂导航，并入供应商库作为第二检索轴 ──
  // 页头 Tab 条（shared/layout/SupplierHubTabs）在 /supplier 与 /industry-belt 间切换；
  // 两个 URL 保留各自的 SEO 落地页与 sitemap 条目。恢复方式：取消下行注释并补回 Factory 图标导入。
  // { path: "/industry-belt", labelKey: "navIndustryBelt", shortLabelKey: "navShortIndustryBelt", icon: Factory },
  { path: "/services", labelKey: "navBiddingServices", icon: LayoutGrid },
  // 投标指南（2026-12-05）：各平台的注册/资质/投标/履约操作指南。
  // 放在「投标服务」之后——同属"怎么投"，用户在服务页看完方案，下一步就是看具体平台怎么操作。
  // 内容是知识页不是数据页，所以不挂 /procurement 下，走独立一级路径 /guides。
  { path: "/guides", labelKey: "navGuides", shortLabelKey: "navShortGuides", icon: BookOpen },
  { path: "/rfq", labelKey: "navRFQ", shortLabelKey: "navShortRFQ", icon: FileText },
  // 第三方服务生态（2026-11-20 独立一级模块：研修培训 + 邀约入驻伙伴墙；
  // 同日用户拍板：置于导航末位——采购需求右侧）
  { path: "/ecosystem", labelKey: "navEcosystem", shortLabelKey: "navShortEcosystem", icon: Puzzle },
  // ── 暂时下架：研修班 /training（2026-11-20 老板决策：研修班入口并入 /ecosystem 第三方服务模块）──
  // 落地页路由与直达网址保留，仅导航不挂载；恢复方式：取消下行注释并补回 GraduationCap 导入。
  // { path: "/training", labelKey: "navTraining", shortLabelKey: "navShortTraining", icon: GraduationCap },
  // ── 暂时下架：工作台 /crm ──
  // 按需求不在页面导航挂载（工作台尚未完善）；页面文件与直接网址均保留，未删除。
  // 恢复方式：取消下行注释，并把 Briefcase 补回上方 lucide-react 导入。
  // { path: "/crm", labelKey: "navWorkbench", shortLabelKey: "navShortWorkbench", icon: Briefcase, alert: true },
];
