/**
 * 企业信息取数 Hook（企业表 supplier）
 * Enterprise Info Hook
 *
 * @module shared/hooks/useEnterpriseInfo
 * @description 调用 GET /api/user/enterprise（后端按 users.supplier_id 关联
 *              supplier 企业表）获取当前用户企业信息。未绑定返回 bound=false。
 *              提供 loading/error/retry。
 *              架构解耦：原 features/auth/hooks 提升至 shared，供 auth/home/settings
 *              多方共享，消除 home→auth 跨 feature 硬依赖（红线 #3）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiCached } from "@/core/http";
import type { IndustryBrief } from "@/core/api/industryInfer";
import { onAppEvent } from "@/core/events";
import { useUserId } from "@/core/auth/useUserId";

/**
 * 企业信息缓存 30s：只为消掉「同一页面多个实例各打一遍」的重复请求，
 * 不承担跨会话缓存职责。写操作（绑定/改资料）都会派 enterprise-changed，
 * hook 收到后以 nonce>0 force 刷新，绕过本 TTL。
 */
const ENTERPRISE_INFO_TTL_MS = 30_000;

/**
 * 企业信息（GET /api/user/enterprise 的 enterprise 字段）。
 *
 * 以前这里是 `Record<string, unknown>`——类型被抹平，tsc/门禁/探针三路都看不见键名，
 * 所以「库里 31 个列名直接上网」这件事在类型面上完全隐形（同口径红线见
 * `types/auth.ts` 与 ARCHITECTURE.md 「先修类型抹平再谈探针」）。
 * 现在按云库 PORTAL_COLUMNS 具名镜像（键 camelCase，与服务端
 * `lib/services/enterprise/view.ts` 同口径）；读写不对称是故意的：
 * **表单字段 key 仍是 supplier 列名**（请求侧允许 snake），回填时经 `toCamelKey` 换键。
 */
export interface EnterpriseInfo {
  id: number;
  company: string;
  country: string;
  countryCode: string | null;
  province: string | null;
  city: string | null;
  address: string | null;
  contact: string;
  position: string | null;
  phone: string;
  email: string;
  website: string;
  legalRep: string | null;
  /** DATE 列：服务端是 Date，过 HTTP 后是 ISO 串 */
  establishedAt: string | null;
  /** DECIMAL（无 decimalNumbers）⇒ 字符串 */
  registeredCapital: string | null;
  creditCode: string | null;
  /** 注册标识类型（缺省按 uscc 处理，见 shared/constants/registration-id） */
  creditCodeType: string | null;
  /** varchar 逗号分隔文本，不是数组 */
  products: string | null;
  verifyStatus: string | null;
  /** 是否存在 status='pending' 的认领（supplier_claims 派生；供应商行上的 claim_status
   *  列已退役，ADR-0017——后端在 GET 返回前经 SupplierClaimRepo.hasPendingClaim 查得） */
  hasPendingClaim: boolean;
  checkNote: string | null;
  /** DECIMAL(5,2) NOT NULL ⇒ 字符串 */
  dataQualityScore: string;
  /** epoch 秒 */
  addtime: number;
  licenseUrl: string | null;
}

/** 同账号采购方身份已上传的执照（供应商表单可「沿用」；只共享文件，不共享审核结论） */
export interface BuyerLicenseBrief {
  buyerId: number;
  orgName: string;
  regNo: string | null;
  filename: string;
  url: string;
  hash: string | null;
  sameEntity: boolean | null;
}

/** 自报主营品目回填报子（GET /api/user/enterprise 随企业行一并返回；取 source='self_report' 落点） */
export interface CommodityNodeBrief {
  code: string;
  nameZh: string;
  /** 英文名（树上的 name_en；树外旧码或历史接口缺省时为空串，展示侧回退 nameZh/code） */
  nameEn?: string;
}

interface EnterpriseResponse {
  bound: boolean;
  linkStatus: string;
  enterprise: EnterpriseInfo | null;
  buyerLicense?: BuyerLicenseBrief | null;
  licenseStale?: boolean;
  /** 当前绑定主体已自报的品目节点（无绑定/读失败为空数组） */
  commodityNodes?: CommodityNodeBrief[];
  /** 所属行业（UGT-I 行业树；与品目无关） */
  industry?: IndustryBrief | null;
  /** 证书展示名（来源=supplier.certification_tags + 150 字典；无绑定/读失败为空数组） */
  certificationNames?: string[];
}

export interface UseEnterpriseInfoReturn {
  bound: boolean;
  linkStatus: string;
  enterprise: EnterpriseInfo | null;
  /** 同账号采购方身份已上传的执照；无则 null */
  buyerLicense: BuyerLicenseBrief | null;
  /** 采购方留存的执照与供应商当前执照不同（只提示，不改状态） */
  licenseStale: boolean;
  /** 当前绑定主体已自报的品目节点（编辑页回填用） */
  commodityNodes: CommodityNodeBrief[];
  /** 所属行业（编辑页回填 / 卡片展示） */
  industry: IndustryBrief | null;
  /** 证书展示名（单一事实源=能力档案，企业信息页只读聚合用） */
  certificationNames: string[];
  loading: boolean;
  error: string | null;
  retry: () => void;
}

export function useEnterpriseInfo(): UseEnterpriseInfoReturn {
  const userId = useUserId();
  const [bound, setBound] = useState(false);
  const [linkStatus, setLinkStatus] = useState("none");
  const [enterprise, setEnterprise] = useState<EnterpriseInfo | null>(null);
  const [buyerLicense, setBuyerLicense] = useState<BuyerLicenseBrief | null>(null);
  const [licenseStale, setLicenseStale] = useState(false);
  const [commodityNodes, setCommodityNodes] = useState<CommodityNodeBrief[]>([]);
  const [industry, setIndustry] = useState<IndustryBrief | null>(null);
  const [certificationNames, setCertificationNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  /** 上一次取数身份：识别登录/登出/换号，换人时先清旧快照再重取 */
  const lastUserIdRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    // 账号身份变化（登录/登出/切换账号）：先清掉上一账号的企业快照再重取。
    // 否则旧账号的「已认证」卡片会滞留到下一账号的页面上，与身份引导横幅串号，
    // 用户会看到「未绑定却提示已认证不能换绑」的自相矛盾状态。
    if (lastUserIdRef.current !== userId) {
      lastUserIdRef.current = userId;
      setBound(false);
      setLinkStatus("none");
      setEnterprise(null);
      setBuyerLicense(null);
      setLicenseStale(false);
      setCommodityNodes([]);
      setIndustry(null);
      setCertificationNames([]);
    }
    // 未登录不取数（对齐 useHasSupplierPool 语义）：接口必然 401，徒增报错噪声
    if (userId === undefined) {
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    // TTL 缓存 30s：同一页面上布局、页面卡片、懒加载的企业引导弹窗各挂一个本 hook，
    // 后挂载的实例直接复用首份响应（此前会再打一次 /api/user/enterprise，经隧道多付一次往返）。
    // nonce>0（retry / enterprise-changed / supplier-pool-changed 事件）时 force 绕过缓存，
    // 保证写操作后立刻读到最新值；TTL 内串行调用也不会把旧值当新值用（写路径都会派事件）。
    apiCached<EnterpriseResponse>("/api/user/enterprise", ENTERPRISE_INFO_TTL_MS, undefined, nonce > 0)
      .then((res) => {
        if (cancelled) return;
        // 2026-10 信封迁移：GET /api/user/enterprise 已返裸载荷，res 即 EnterpriseResponse 本体
        const d = res;
        setBound(!!d?.bound);
        setLinkStatus(d?.linkStatus || "none");
        setEnterprise(d?.enterprise ?? null);
        setBuyerLicense(d?.buyerLicense ?? null);
        setLicenseStale(Boolean(d?.licenseStale));
        setCommodityNodes(Array.isArray(d?.commodityNodes) ? d.commodityNodes : []);
        setIndustry(d?.industry ?? null);
        setCertificationNames(Array.isArray(d?.certificationNames) ? d.certificationNames : []);
      })
      .catch((e) => {
        if (!cancelled) {
          setBound(false);
          setEnterprise(null);
          setBuyerLicense(null);
          setLicenseStale(false);
          setCommodityNodes([]);
          setIndustry(null);
          setCertificationNames([]);
          setError(e instanceof Error ? e.message : "load-failed");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);

  // 跨实例同步：身份两侧任一变更（企业绑定/解绑、供应商资源库增删）后，所有订阅者
  // （settings layout 排他显隐、home 顶部身份引导卡片）即时重取 bound，避免不及时排他。
  // 事件仅由写操作端点派发（非取数本身），不会形成回环。
  useEffect(() => {
    const offEnt = onAppEvent("supply-os:enterprise-changed", () => setNonce((n) => n + 1));
    const offPool = onAppEvent("supply-os:supplier-pool-changed", () => setNonce((n) => n + 1));
    return () => {
      offEnt();
      offPool();
    };
  }, []);

  return {
    bound,
    linkStatus,
    enterprise,
    buyerLicense,
    licenseStale,
    commodityNodes,
    industry,
    certificationNames,
    loading,
    error,
    retry,
  };
}
