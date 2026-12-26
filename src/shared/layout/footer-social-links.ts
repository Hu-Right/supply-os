/**
 * 页脚社交链接（原 crm.link 表 7 行，2026-08-13 录入后从未变更）。
 * 纯站点品牌配置，不是业务数据：写死在前端，改链接随前端发布，不再经数据库 / API。
 *
 * 2026-12-26：原 7 条链接均未核实归属，多个账号名属于其他业务品牌，
 * WhatsApp 号码也与官网公示客服电话不一致。先全部下线，待核验为云境采购
 * 官方账号后再逐条补回；空数组时 AppFooter 不渲染社交图标区。
 */
export interface FooterSocialLink {
  id: number;
  name: string;
  url: string;
  icon: string;
}

export const FOOTER_SOCIAL_LINKS: readonly FooterSocialLink[] = [];
