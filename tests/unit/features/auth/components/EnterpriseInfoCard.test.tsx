import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// t() 实现可切换：默认返回键名；个别用例里让键缺失（回空串），
// 用来钉住组件里成片的 `t(key) || 中文兜底` 分支（服务端 bundle 缺键时的真实行为）。
const { tState, localeState } = vi.hoisted(() => ({
  tState: { impl: (key: string) => key },
  localeState: { value: "zh" as string },
}));
vi.mock("@/core/i18n", () => ({
  useLocale: () => ({ t: (key: string) => tState.impl(key), locale: localeState.value }),
}));

import { EnterpriseInfoCard } from "@/features/auth/components/EnterpriseInfoCard";
import type { EnterpriseInfo } from "@/shared/hooks/useEnterpriseInfo";

// GET /api/user/enterprise 的 enterprise 字段（响应视图，30 列 + 派生键 hasPendingClaim）。
// 以前这里是个任意键的 snake 字典（类型被抹平），所以缺键、多键都不报——现在按契约补齐：
// 原来根本没给的键用空值（卡片仍渲染为 “-”，与旧行为逐格一致）。
const mockRow: EnterpriseInfo = {
  id: 54,
  company: "宝通集团有限公司",
  country: "中国",
  countryCode: "CN",
  province: "上海",
  city: "上海",
  address: "上海市徐汇区定安路55号",
  addtime: 1780000000,
  dataQualityScore: "75.00",
  contact: "卢慧慧",
  position: "销售经理",
  phone: "15849125405",
  email: "huihui.lu@ex-channel.com",
  website: "-",
  legalRep: "-",
  establishedAt: "2003-09-19",
  registeredCapital: "3000万元",
  creditCode: "-",
  creditCodeType: "uscc",
  products: "智算模块",
  // 以下旧夹具根本没给（当时不报），现在显式给空值保持卡片渲染不变
  checkNote: "",
  licenseUrl: "",
  verifyStatus: null,
  // 认领处理中由 supplier_claims 派生（supplier.claim_status 已退役，ADR-0017）
  hasPendingClaim: false,
};

const noop = vi.fn();

describe("EnterpriseInfoCard", () => {
  it("加载中显示骨架屏", () => {
    const { container } = render(
      <EnterpriseInfoCard enterprise={null} loading error={null} onRetry={noop} onBind={noop} />,
    );
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
  });

  it("加载失败显示错误与重试", () => {
    render(
      <EnterpriseInfoCard enterprise={null} loading={false} error="boom" onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseLoadError")).toBeInTheDocument();
    expect(screen.getByText("authEnterpriseRetry")).toBeInTheDocument();
  });

  it("未绑定显示引导与立即绑定", () => {
    render(
      <EnterpriseInfoCard enterprise={null} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseNotBoundDesc")).toBeInTheDocument();
    expect(screen.getByText("authEnterpriseBindNow")).toBeInTheDocument();
  });

  it("已绑定渲染分组表格（公司名/分组标题/字段值）", () => {
    render(
      <EnterpriseInfoCard enterprise={mockRow} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    // 头部公司名 + 确认后公司名单元格（多处出现）
    expect(screen.getAllByText("宝通集团有限公司").length).toBeGreaterThan(0);
    expect(screen.getByText("authEnterpriseDomestic")).toBeInTheDocument();
    // 三个分组标题
    expect(screen.getByText("settingsBasicInfo")).toBeInTheDocument();
    expect(screen.getByText("authEnterpriseGroupContact")).toBeInTheDocument();
    expect(screen.getByText("authEnterpriseGroupBusiness")).toBeInTheDocument();
    // 字段值（联系/工商）
    expect(screen.getByText("卢慧慧")).toBeInTheDocument();
    expect(screen.getByText("3000万元")).toBeInTheDocument();
    expect(screen.getByText("智算模块")).toBeInTheDocument();
    // 资料完整度百分比（100 分制加权分，展示保留一位小数）
    expect(screen.getByText("75.0%")).toBeInTheDocument();
  });

  it("主营品目按 locale 显示英文名（UGT 码不变）", () => {
    localeState.value = "en";
    try {
      render(
        <EnterpriseInfoCard
          enterprise={mockRow}
          commodityNodes={[{ code: "UGT-0101", nameZh: "电力、热力", nameEn: "Electricity and Heat" }]}
          industry={{
            code: "UGT-I-0301",
            nameZh: "制造业设备",
            nameEn: "Manufacturing Equipment",
            path: ["制造业", "制造业设备"],
            pathEn: ["Manufacturing", "Manufacturing Equipment"],
          }}
          loading={false}
          error={null}
          onRetry={noop}
          onBind={noop}
        />,
      );
      expect(screen.getByText(/Electricity and Heat/)).toBeInTheDocument();
      expect(screen.queryByText(/电力、热力/)).not.toBeInTheDocument();
      expect(screen.getByText(/Manufacturing \/ Manufacturing Equipment/)).toBeInTheDocument();
      expect(screen.queryByText(/制造业 \/ 制造业设备/)).not.toBeInTheDocument();
    } finally {
      localeState.value = "zh";
    }
  });

  it("基本情况不再暴露内部主键与「确认后公司名」，省市合并为所在地区", () => {
    render(
      <EnterpriseInfoCard enterprise={mockRow} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.queryByText("authEnterpriseId")).not.toBeInTheDocument();
    expect(screen.queryByText("authEnterpriseNameConfirmed")).not.toBeInTheDocument();
    // 省份/城市两格合并为一格「上海 · 上海」
    expect(screen.getByText("上海 · 上海")).toBeInTheDocument();
    expect(screen.getByText("authEnterpriseRegion")).toBeInTheDocument();
  });

  it("关键字段缺失时给出「待补资料」清单（数据来自本行空值，不重算完整度）", () => {
    render(
      <EnterpriseInfoCard
        enterprise={{ ...mockRow, legalRep: "", registeredCapital: "" }}
        loading={false}
        error={null}
        onRetry={noop}
        onBind={noop}
      />,
    );
    expect(screen.getByText("authEnterpriseMissingLabel")).toBeInTheDocument();
    expect(screen.getByText("authEnterpriseMissingItems")).toBeInTheDocument();
  });

  it("认证标三态：审核中/已认证/已驳回", () => {
    const { rerender } = render(
      <EnterpriseInfoCard enterprise={{ ...mockRow, verifyStatus: "pending" }} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseVerifyProcessing")).toBeInTheDocument();

    rerender(
      <EnterpriseInfoCard enterprise={{ ...mockRow, verifyStatus: "done" }} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseVerifyApproved")).toBeInTheDocument();

    rerender(
      <EnterpriseInfoCard enterprise={{ ...mockRow, verifyStatus: "rejected", checkNote: "资质不全" }} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseVerifyRejected")).toBeInTheDocument();
    expect(screen.getByText(/资质不全/)).toBeInTheDocument();
  });

  it("认领待核优先于资质已认证：hasPendingClaim 时显示审核中", () => {
    // 与后端排他闸口同一口径（shared/utils/enterprise-status）：认领通过前，
    // 账号侧绑定仍是临时态，不能因为主体 verify_status=done 就报「已认证」。
    // 认领处理中由 supplier_claims 派生（claim_status 已退役，ADR-0017）。
    render(
      <EnterpriseInfoCard enterprise={{ ...mockRow, verifyStatus: "done", hasPendingClaim: true }} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseVerifyProcessing")).toBeInTheDocument();
    expect(screen.queryByText("authEnterpriseVerifyApproved")).not.toBeInTheDocument();
  });

  it("归属已确认但资质列未写（verify_status 为空、无 pending 认领）→ 不再报已认证，只报已绑定", () => {
    render(
      <EnterpriseInfoCard enterprise={{ ...mockRow, verifyStatus: null, hasPendingClaim: false }} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseStatusLinked")).toBeInTheDocument();
    expect(screen.queryByText("authEnterpriseVerifyApproved")).not.toBeInTheDocument();
  });

  it("已绑定但无任何审核状态 → 中性「已绑定」标（复用他人历史档案的行）", () => {
    render(
      <EnterpriseInfoCard enterprise={{ ...mockRow, verifyStatus: null, hasPendingClaim: false }} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.getByText("authEnterpriseStatusLinked")).toBeInTheDocument();
    expect(screen.queryByText("authEnterpriseVerifyApproved")).not.toBeInTheDocument();
  });

  it("t() 缺键（服务端 bundle 未含该键）→ 所有标签回落组件内中文兜底", () => {
    tState.impl = () => "";
    try {
      render(<EnterpriseInfoCard enterprise={mockRow} loading={false} error={null} onRetry={noop} onBind={noop} />);
      // 只要真实渲染一次，那些 `t(key) || 中文` 的兜底路径全部走到；断言取代表性几个
      expect(screen.getByText("所在地区")).toBeInTheDocument();
      expect(screen.getByText("经营地址")).toBeInTheDocument();
      expect(screen.getAllByText(/统一社会信用代码/).length).toBeGreaterThan(0);
      expect(screen.getByText("资料完整度")).toBeInTheDocument();
      expect(screen.getAllByText(/待补资料|还缺/).length).toBeGreaterThan(0);
    } finally {
      tState.impl = (key: string) => key;
    }
  });

  it("稀疏行（字段全空 + 国际 + 未合作）→ 空值走占位符，公司名回落到 company", () => {
    render(
      <EnterpriseInfoCard
        enterprise={{
          ...mockRow,
          countryCode: "US",
          province: "",
          city: "",
          address: "",
          addtime: 0,
          dataQualityScore: "0",
          contact: "",
          position: "",
          phone: "",
          email: "",
          website: "",
          legalRep: "",
          establishedAt: "",
          registeredCapital: "",
          creditCode: "",
          products: "",
          checkNote: "",
        }}
        loading={false}
        error={null}
        onRetry={noop}
        onBind={noop}
      />,
    );
    // 卡片标题与表格内都取 company（同一值，故允许多个）
    expect(screen.getAllByText("宝通集团有限公司").length).toBeGreaterThan(0);
  });

  it("换照进展横幅：pending 持续展示审核中（不靠一次性 toast）", () => {
    render(
      <EnterpriseInfoCard
        enterprise={mockRow}
        licenseChange={{ id: 4, status: "pending", rejectReason: null, createdAt: null }}
        loading={false}
        error={null}
        onRetry={noop}
        onBind={noop}
      />,
    );
    expect(screen.getByText("authEnterpriseLicenseUnderReview")).toBeInTheDocument();
  });

  it("换照进展横幅：rejected 展示驳回文案与原因；approved/无单不展示", () => {
    const { rerender } = render(
      <EnterpriseInfoCard
        enterprise={mockRow}
        licenseChange={{ id: 4, status: "rejected", rejectReason: "图片模糊", createdAt: null }}
        loading={false}
        error={null}
        onRetry={noop}
        onBind={noop}
      />,
    );
    expect(screen.getByText(/authEnterpriseLicenseChangeRejected/)).toBeInTheDocument();
    expect(screen.getByText(/：图片模糊/)).toBeInTheDocument();

    rerender(
      <EnterpriseInfoCard
        enterprise={mockRow}
        licenseChange={{ id: 4, status: "approved", rejectReason: null, createdAt: null }}
        loading={false}
        error={null}
        onRetry={noop}
        onBind={noop}
      />,
    );
    expect(screen.queryByText("authEnterpriseLicenseUnderReview")).not.toBeInTheDocument();
    expect(screen.queryByText("authEnterpriseLicenseChangeRejected")).not.toBeInTheDocument();

    rerender(
      <EnterpriseInfoCard enterprise={mockRow} loading={false} error={null} onRetry={noop} onBind={noop} />,
    );
    expect(screen.queryByText("authEnterpriseLicenseUnderReview")).not.toBeInTheDocument();
  });
});
