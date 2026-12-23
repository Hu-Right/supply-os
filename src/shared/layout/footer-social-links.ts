/**
 * 页脚社交链接（原 crm.link 表 7 行，2026-08-13 录入后从未变更）。
 * 纯站点品牌配置，不是业务数据：写死在前端，改链接随前端发布，不再经数据库 / API。
 */
export interface FooterSocialLink {
  id: number;
  name: string;
  url: string;
  icon: string;
}

export const FOOTER_SOCIAL_LINKS: readonly FooterSocialLink[] = [
  {
    id: 2,
    name: "Facebook",
    url: "https://www.facebook.com/share/14U4Yy45bi5/?mibextid=wwXIfr",
    icon: "facebook",
  },
  {
    id: 3,
    name: "Instagram",
    url: "https://www.instagram.com/smart_mobility_by_xql?igsh=eHVtejh1ZjA3eXJo&utm_source=qr",
    icon: "instagram",
  },
  {
    id: 4,
    name: "TikTok",
    url: "https://www.tiktok.com/@green.alen?_r=1&_t=ZS-92TcACtkhku",
    icon: "tiktok",
  },
  {
    id: 5,
    name: "YouTube",
    url: "https://youtube.com/@zsucci-g6o?si=w2DUhMmIwm7oIPlH",
    icon: "Youtube",
  },
  {
    id: 6,
    name: "Twitter",
    url: "https://x.com/hymotocycle?s=11",
    icon: "tuite",
  },
  {
    id: 7,
    name: "Pinterest",
    url: "https://www.pinterest.com/sinogigafactory/",
    icon: "pinterest",
  },
  {
    id: 8,
    name: "WhatsApp",
    url: "https://wa.me/8619883134825",
    icon: "whatsapp",
  },
];
