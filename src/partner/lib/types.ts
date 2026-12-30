export type Capability = "publish" | "channel";

export type DemandStatus = "draft" | "submitted" | "under_review" | "need_info" | "approved" | "published" | "closed";
export type DemandFilter = "all" | "draft" | "under_review" | "need_info" | "approved" | "published";
export type RegistrationFilter = "all" | "month" | "week" | "personal" | "enterprise";
export type ScopeType = "industry" | "department" | "commodity";

export interface AccountSummary {
  id: number;
  name: string;
  email: string;
  phone: string;
  initials: string;
  org: string;
}

export interface BoardSummary {
  id: string;
  code: string;
  name: string;
  countryCode: string;
  countryName: string;
  scopeType: ScopeType;
  industryCode: string | null;
  commodityCode: string | null;
  scopeName: string | null;
  status: string;
}

export type BoardApplicationStatus = "pending_review" | "active" | "rejected" | "paused" | "retired";

export interface BoardApplication {
  id: string;
  name: string;
  countryName: string;
  industryCode: string | null;
  status: BoardApplicationStatus;
  reviewNote: string;
  submittedAt: string;
  updatedAt: string;
}

export interface Me {
  account: AccountSummary;
  capabilities: Capability[];
  boards: BoardSummary[];
  channel: { code: string } | null;
}

export interface DemandSummary {
  id: number;
  ref: string;
  boardId: string;
  boardName: string;
  title: string;
  category: string;
  buyerName: string;
  status: DemandStatus;
  /** 含撤回/到期细分的展示状态；状态机流转仍用 status */
  displayStatus: string;
  closeReason: string;
  deadline: string;
  updatedAt: string;
}

export interface DemandEvent {
  label: string;
  at: string;
  tone: string | null;
  note: string | null;
}

export interface DemandAttachment {
  name: string;
  size: string;
}

export interface DemandDetail extends DemandSummary {
  description: string;
  buyerType: string;
  valueAmount: number | null;
  currency: string;
  hideBudget: boolean;
  delivery: string;
  sourceUrl: string;
  contactEmail: string;
  notes: string;
  reviewNote: string;
  createdAt: string;
  submittedAt: string | null;
  publishedAt: string | null;
  timeline: DemandEvent[];
  attachments: DemandAttachment[];
  /** 同一采购主体/主品目/截止时间的已有关联需求 */
  duplicateOf: { id: number; ref: string; title: string; status: string } | null;
  /** 供应商提问；代理方可在详情页公开答复 */
  questions: DemandQuestion[];
}

export interface DemandQuestion {
  id: number;
  question: string;
  status: "pending" | "answered";
  answer: string;
  createdAt: number;
  answeredAt: number | null;
}

export interface ChannelRegistration {
  id: number;
  name: string;
  phone: string;
  registeredAt: string;
  accountType: string;
  accountStatus: string;
}

export interface ChannelStats {
  total: number;
  month: number;
  week: number;
  personal: number;
  enterprise: number;
}

export interface ChannelTrendBucket {
  label: string;
  start: string;
  end: string;
  count: number;
}

export interface ChannelSummary {
  code: string;
  link: string;
  since: string;
  stats: ChannelStats;
  trend: ChannelTrendBucket[];
  recent: ChannelRegistration[];
}

export interface ChannelRegistrationsResponse {
  items: ChannelRegistration[];
  total: number;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
