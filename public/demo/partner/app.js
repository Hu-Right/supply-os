/* 云境合作伙伴门户 — interactive demo v3 (vanilla JS, no build step) */
(function () {
  "use strict";

  /* ══════════════════════ small helpers ══════════════════════ */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var STORE_KEY = "yunos-partner-portal-demo-v4";
  var DEMO_YEAR = 2026;

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function plusDays(days) {
    var d = new Date();
    d.setDate(d.getDate() + days);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function fmtDate(s) {
    if (!s) return "—";
    var d = new Date(String(s).length === 10 ? s + "T00:00:00Z" : s);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("zh-CN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }
  function daysLabel(deadline) {
    if (!deadline) return "";
    var diff = Math.round((Date.parse(deadline + "T00:00:00Z") - Date.parse(todayISO() + "T00:00:00Z")) / 86400000);
    if (isNaN(diff)) return "";
    if (diff < 0) return "已截止";
    if (diff === 0) return "今天截止";
    return "还有 " + diff + " 天";
  }
  function fmtMoney(amount, currency) {
    var n = Number(amount);
    if (!isFinite(n)) return "—";
    try {
      return new Intl.NumberFormat("zh-CN", { style: "currency", currency: currency || "USD", maximumFractionDigits: 0 }).format(n);
    } catch (e) {
      return (currency || "") + " " + n.toLocaleString("en-US");
    }
  }
  function displayValue(d) {
    if (d.hideBudget) return "未公开";
    if (d.valueAmount == null || d.valueAmount === "") return "未说明";
    return fmtMoney(d.valueAmount, d.currency);
  }
  function prettyUrl(u) {
    try { var x = new URL(u); return x.hostname.replace(/^www\./, "") + (x.pathname === "/" ? "" : x.pathname) + (x.search || ""); }
    catch (e) { return u; }
  }
  function fileSize(bytes) {
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
    if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " B";
  }

  /* ══════════════════════ icons ══════════════════════ */
  var ICONS = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    building: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 8h1M14 8h1M9 12h1M14 12h1M9 16h1M14 16h1"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.4 2.4 4.6-4.8"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
    sparkles: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    external: '<path d="M14 3h7v7M21 3l-9 9"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    paperclip: '<path d="m21 11-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.1-1.1"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M7 3v6h10"/><path d="M7 21v-8h10v8"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>' 
  };
  function icon(name, size) {
    size = size || 18;
    return '<svg class="ic" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
  }
  function flagBR(w) {
    w = w || 28;
    var h = Math.round(w * 0.7);
    return '<svg class="flag" width="' + w + '" height="' + h + '" viewBox="0 0 60 42" role="img" aria-label="Brazil"><rect width="60" height="42" fill="#009C3B"/><path d="M30 4 55 21 30 38 5 21Z" fill="#FFDF00"/><circle cx="30" cy="21" r="8.5" fill="#002776"/><path d="M21.6 19.5c5.6 2.8 11.3 2.8 16.8 0" stroke="#fff" stroke-width="1.6" fill="none"/></svg>';
  }

  /* ══════════════════════ seed ══════════════════════ */
  function seed() {
    return {
      version: 4,
      authed: true,
      seq: 45,
      currentAccount: "mariana",
      accounts: [
        { id: "mariana", name: "Mariana Duarte", email: "mariana@atlasbrasil.com.br", initials: "MD", org: "Atlas Brasil · 负责人", boardIds: ["BR-MED-01"], channelPartnerId: "CH-BR9K2M4Q" },
        { id: "lina", name: "李娜", email: "lina@atlasbrasil.com.br", initials: "LN", org: "Atlas Brasil · 发布专员", boardIds: ["BR-MED-01"], channelPartnerId: null },
        { id: "zhou", name: "周俊波", email: "zhoujunbo@example.com", initials: "ZJ", org: "渠道商", boardIds: [], channelPartnerId: "CH-BR9K2M4Q" },
        { id: "liuyang", name: "刘洋", email: "liuyang@example.com", initials: "LY", org: "新账号 · 未授权", boardIds: [], channelPartnerId: null }
      ],
      publisher: {
        name: "Atlas Brasil",
        contact: "Mariana Duarte",
        email: "mariana@atlasbrasil.com.br",
        initials: "MD"
      },
      board: {
        id: "BR-MED-01",
        country: "巴西",
        sector: "医疗器械与医疗服务",
        name: "巴西 · 医疗器械与医疗服务",
        since: "2026年11月",
        status: "运营中"
      },
      wizard: null,
      demands: [
        {
          id: "d1", ref: "PN-2026-0041",
          title: "区域医院网络电外科设备及耗材采购",
          titleZh: "区域医院网络电外科设备及耗材采购",
          category: "医疗设备",
          description: "巴伊亚州卫生厅计划采购 18 台电外科发生器（300 W）及配套单极、双极配件，并为区域医院网络签订为期 12 个月的耗材框架协议。合同包含交付、安装及临床培训。\n\n投标人需能够提供葡语售后支持，设备质保期不少于 24 个月。",
          buyerName: "Secretaria de Saúde do Estado da Bahia",
          buyerType: "州政府",
          valueAmount: 4200000, currency: "BRL", hideBudget: false,
          deadline: "2027-01-30",
          delivery: "巴西 · 巴伊亚州萨尔瓦多",
          sourceUrl: "https://example.gov.br/saude/editais/041-2026",
          contactEmail: "licitacao@example.gov.br",
          notes: "",
          attachments: [
            { name: "edital-041-2026-technical-annex.pdf", size: "1.8 MB" },
            { name: "price-estimate-worksheet.xlsx", size: "42 KB" }
          ],
          consents: { source: true, review: true, publish: true },
          status: "published", createdAt: "2026-12-15", submittedAt: "2026-12-15", publishedAt: "2026-12-18", updatedAt: "2026-12-18",
          reviewNote: "",
          timeline: [
            { label: "已提交审核", at: "2026-12-15" },
            { label: "开始审核", at: "2026-12-16", tone: "info" },
            { label: "已发布", at: "2026-12-18", tone: "success", note: "审核团队已通过。" }
          ]
        },
        {
          id: "d2", ref: "PN-2026-0043",
          title: "圣保罗市疫苗配送冷链物流服务采购",
          titleZh: "圣保罗市疫苗配送冷链物流服务采购",
          category: "物流与运输",
          description: "为市政免疫规划项目设计并运营温控（2–8 °C）仓储及最后一公里配送服务。服务范围覆盖 24 个市政卫生区，包含持续温度监测、应急备用库存及月度对账报告，合同期 12 个月。",
          buyerName: "Prefeitura de São Paulo — Secretaria Municipal da Saúde",
          buyerType: "市政府",
          valueAmount: 2850000, currency: "BRL", hideBudget: false,
          deadline: "2027-02-12",
          delivery: "巴西 · 圣保罗",
          sourceUrl: "https://example.gov.br/saude-sp/editais/2026-188",
          contactEmail: "",
          notes: "",
          attachments: [{ name: "scope-of-work-vaccine-logistics.pdf", size: "640 KB" }],
          consents: { source: true, review: true, publish: true },
          status: "under_review", createdAt: "2026-12-22", submittedAt: "2026-12-23", publishedAt: null, updatedAt: "2026-12-23",
          reviewNote: "",
          timeline: [{ label: "已提交审核", at: "2026-12-23" }]
        },
        {
          id: "d3", ref: "PN-2026-0040",
          title: "便携式超声系统（24 台）",
          titleZh: "便携式超声系统（24 台）",
          category: "医疗设备",
          description: "采购 24 台便携式超声系统，用于急诊和重症监护病房的床旁评估。供应商须包含探头、三年质保及现场培训。预计交付城市尚未确认。",
          buyerName: "Hospital das Clínicas — Ribeirão Preto",
          buyerType: "公立医院",
          valueAmount: 310000, currency: "USD", hideBudget: false,
          deadline: "2027-01-22",
          delivery: "",
          sourceUrl: "",
          contactEmail: "",
          notes: "",
          attachments: [],
          consents: { source: true, review: true, publish: true },
          status: "need_info", createdAt: "2026-12-19", submittedAt: "2026-12-19", publishedAt: null, updatedAt: "2026-12-21",
          reviewNote: "请补充官方来源链接和预计交付城市；技术规格中还需说明是否包含探头。",
          timeline: [
            { label: "已提交审核", at: "2026-12-19" },
            { label: "需修改", at: "2026-12-21", tone: "warning", note: "请补充官方来源链接和预计交付城市；技术规格中还需说明是否包含探头。" }
          ]
        },
        {
          id: "d4", ref: "PN-2026-0044",
          title: "市政供水公司柴油发电机组采购",
          titleZh: "市政供水公司柴油发电机组采购",
          category: "能源与电力",
          description: "为供水泵站供应并调试 4 台 250 kVA 柴油发电机组（含自动切换开关），包含燃油箱、降噪外壳、安装及 12 个月维护服务。",
          buyerName: "Companhia de Águas e Esgotos do Ceará (Cagece)",
          buyerType: "国有企业",
          valueAmount: 1900000, currency: "BRL", hideBudget: false,
          deadline: "2027-02-28",
          delivery: "巴西 · 塞阿拉州福塔莱萨",
          sourceUrl: "https://example.gov.br/cagece/editais/2026-072",
          contactEmail: "",
          notes: "",
          attachments: [],
          consents: { source: false, review: true, publish: false },
          status: "draft", createdAt: "2026-12-24", submittedAt: null, publishedAt: null, updatedAt: "2026-12-24",
          reviewNote: "",
          timeline: []
        },
        {
          id: "d5", ref: "PN-2026-0035",
          title: "12 家基层诊所数字化 X 射线设备维保服务采购",
          titleZh: "12 家基层诊所数字化 X 射线设备维保服务采购",
          category: "医疗服务",
          description: "为州基层医疗网络的 12 间数字化 X 射线检查室提供预防性及纠正性维护，包括远程诊断、每年两次现场巡检和备件更换。关键故障响应时间：24 小时。",
          buyerName: "伯南布哥州卫生厅（Secretaria de Saúde de Pernambuco）",
          buyerType: "州政府",
          valueAmount: 960000, currency: "BRL", hideBudget: false,
          deadline: "2027-01-15",
          delivery: "巴西 · 伯南布哥州累西腓",
          sourceUrl: "https://example.gov.br/saude-pe/editais/2026-201",
          contactEmail: "",
          notes: "",
          attachments: [{ name: "maintenance-scope-and-sla.pdf", size: "512 KB" }],
          consents: { source: true, review: true, publish: true },
          status: "published", createdAt: "2026-11-28", submittedAt: "2026-11-28", publishedAt: "2026-12-02", updatedAt: "2026-12-02",
          reviewNote: "",
          timeline: [
            { label: "已提交审核", at: "2026-11-28" },
            { label: "开始审核", at: "2026-11-29", tone: "info" },
            { label: "已发布", at: "2026-12-02", tone: "success", note: "审核团队已通过。" }
          ]
        },
        {
          id: "d6", ref: "PN-2026-0032",
          title: "实验室试剂及分析仪耗材 12 个月框架协议采购",
          titleZh: "实验室试剂及分析仪耗材 12 个月框架协议采购",
          category: "实验室耗材",
          description: "签订临床生化试剂、校准品及质控品的框架协议，须与研究所现有分析仪机型兼容。协议期 12 个月，按季度分批下单，温控物品采用冷链配送。",
          buyerName: "Fundação Oswaldo Cruz (Fiocruz)",
          buyerType: "公立科研机构",
          valueAmount: 1750000, currency: "BRL", hideBudget: false,
          deadline: "2027-01-08",
          delivery: "巴西 · 里约热内卢",
          sourceUrl: "https://example.gov.br/fiocruz/editais/2026-014",
          contactEmail: "",
          notes: "",
          attachments: [{ name: "analyser-fleet-list.xlsx", size: "88 KB" }],
          consents: { source: true, review: true, publish: true },
          status: "published", createdAt: "2026-11-20", submittedAt: "2026-11-20", publishedAt: "2026-11-24", updatedAt: "2026-11-24",
          reviewNote: "",
          timeline: [
            { label: "已提交审核", at: "2026-11-20" },
            { label: "开始审核", at: "2026-11-21", tone: "info" },
            { label: "已发布", at: "2026-11-24", tone: "success", note: "审核团队已通过。" }
          ]
        }
      ],

      channel: {
        code: "CH-BR9K2M4Q",
        link: "https://osneosmart.com/r/CH-BR9K2M4Q",
        since: "2026-03-18",
        registrations: [
          { id: "r01", name: "陈晨", phone: "138****2210", registeredAt: "2026-12-23", type: "personal", verified: false, via: "link" },
          { id: "r02", name: "林晓雯", phone: "139****8821", registeredAt: "2026-12-22", type: "enterprise", company: "宁波海川进出口有限公司", verified: true, via: "code" },
          { id: "r03", name: "王磊", phone: "186****4173", registeredAt: "2026-12-21", type: "personal", verified: false, via: "link" },
          { id: "r04", name: "赵敏", phone: "137****6652", registeredAt: "2026-12-18", type: "enterprise", company: "深圳启明医疗科技有限公司", verified: true, via: "link" },
          { id: "r05", name: "刘洋", phone: "135****0937", registeredAt: "2026-12-15", type: "personal", verified: false, via: "code" },
          { id: "r06", name: "周婷", phone: "159****3380", registeredAt: "2026-12-08", type: "personal", verified: false, via: "link" },
          { id: "r07", name: "吴昊", phone: "188****7241", registeredAt: "2026-12-04", type: "enterprise", company: "义乌市嘉禾贸易有限公司", verified: false, via: "link" },
          { id: "r08", name: "孙倩", phone: "136****5096", registeredAt: "2026-11-29", type: "personal", verified: false, via: "code" },
          { id: "r09", name: "李强", phone: "150****2164", registeredAt: "2026-11-25", type: "enterprise", company: "青岛润泽供应链有限公司", verified: true, via: "link" },
          { id: "r10", name: "何雨", phone: "132****8742", registeredAt: "2026-11-19", type: "personal", verified: false, via: "link" },
          { id: "r11", name: "张伟", phone: "189****5518", registeredAt: "2026-11-12", type: "personal", verified: false, via: "code" },
          { id: "r12", name: "郭佳", phone: "138****9904", registeredAt: "2026-11-06", type: "enterprise", company: "杭州云桥数字科技有限公司", verified: true, via: "link" },
          { id: "r13", name: "郑楠", phone: "152****3376", registeredAt: "2026-10-28", type: "personal", verified: false, via: "link" },
          { id: "r14", name: "冯凯", phone: "177****4605", registeredAt: "2026-10-20", type: "personal", verified: false, via: "code" },
          { id: "r15", name: "许晴", phone: "173****8032", registeredAt: "2026-10-09", type: "enterprise", company: "苏州优联供应链管理有限公司", verified: false, via: "link" },
          { id: "r16", name: "邓超", phone: "131****7427", registeredAt: "2026-09-27", type: "personal", verified: false, via: "link" },
          { id: "r17", name: "曹颖", phone: "156****1103", registeredAt: "2026-09-15", type: "personal", verified: false, via: "code" },
          { id: "r18", name: "彭博", phone: "158****6694", registeredAt: "2026-08-30", type: "enterprise", company: "广州远帆国际物流有限公司", verified: true, via: "link" },
          { id: "r19", name: "唐宁", phone: "134****5279", registeredAt: "2026-08-18", type: "personal", verified: false, via: "link" },
          { id: "r20", name: "韩梅", phone: "187****3846", registeredAt: "2026-08-02", type: "personal", verified: false, via: "code" },
          { id: "r21", name: "谢军", phone: "180****0561", registeredAt: "2026-07-21", type: "enterprise", company: "厦门海丝贸易有限公司", verified: false, via: "link" },
          { id: "r22", name: "罗静", phone: "151****2954", registeredAt: "2026-07-03", type: "personal", verified: false, via: "link" }
        ]
      }
    };
  }

  /* ══════════════════════ state & persistence ══════════════════════ */
  var state;
  var mem = {
    sidebarOpen: false,
    demoOpen: false,
    previewId: null,
    search: "",
    regSearch: "",
    loginStep: "email",
    loginEmail: "",
    loginError: ""
  };

  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* file:// or private mode: ignore */ }
  }
  function loadState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 4) return null;
      if (!Array.isArray(parsed.demands) || !parsed.board || !parsed.publisher) return null;
      return parsed;
    } catch (e) { return null; }
  }
  state = loadState() || seed();

  /* ══════════════════════ status helpers ══════════════════════ */
  var STATUS_LABEL = { draft: "草稿", under_review: "审核中", need_info: "需修改", published: "已发布", closed: "已关闭" };
  function statusPill(status) {
    return '<span class="pill pill-' + status + '"><span class="dot"></span>' + (STATUS_LABEL[status] || esc(status)) + "</span>";
  }
  function countBy(status) {
    if (status === "all") return state.demands.length;
    return state.demands.filter(function (d) { return d.status === status; }).length;
  }
  function sortedDemands() {
    return state.demands.slice().sort(function (a, b) {
      return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });
  }
  function findDemand(id) {
    for (var i = 0; i < state.demands.length; i++) if (state.demands[i].id === id) return state.demands[i];
    return null;
  }
  function nextRef() {
    var n = state.seq++;
    return "PN-2026-" + String(n).padStart(4, "0");
  }


  /* ══════════════════════ partner accounts & grants (demo) ══════════════════════
     A capability is never picked by the user. It is derived from what the signed-in
     account is actually bound to: a board grant gives "publish"; a channel partner
     record gives "channel". No binding → no capability → no menu and no data. */
  function accountById(id) {
    var list = state.accounts || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function accountByEmail(email) {
    var e = String(email || "").trim().toLowerCase();
    var list = state.accounts || [];
    for (var i = 0; i < list.length; i++) if (String(list[i].email || "").toLowerCase() === e) return list[i];
    return null;
  }
  function currentAccount() {
    return accountById(state.currentAccount) || (state.accounts || [])[0] || {
      id: "guest", name: state.publisher.contact, email: state.publisher.email, initials: state.publisher.initials,
      boardIds: [], channelPartnerId: null
    };
  }
  function capsOfAccount(a) {
    var caps = [];
    if (!a) return caps;
    var boards = Array.isArray(a.boardIds) ? a.boardIds : [];
    if (state.board && boards.indexOf(state.board.id) !== -1) caps.push("publish");
    if (a.channelPartnerId && state.channel && a.channelPartnerId === state.channel.code) caps.push("channel");
    return caps;
  }
  function capabilities() { return capsOfAccount(currentAccount()); }
  function hasCap(cap) { return capabilities().indexOf(cap) !== -1; }
  function capsLabel(caps) {
    var p = caps.indexOf("publish") !== -1, c = caps.indexOf("channel") !== -1;
    if (p && c) return "发布方 + 渠道商";
    if (p) return "发布方";
    if (c) return "渠道商";
    return "未授权";
  }
  function landingHashForAccount(a) {
    var c = capsOfAccount(a);
    if (c.indexOf("publish") !== -1) return "#/overview";
    if (c.indexOf("channel") !== -1) return "#/channel";
    return "#/noaccess";
  }
  function landingHash() { return landingHashForAccount(currentAccount()); }
  function addDaysISO(iso, delta) {
    var d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }
  function channelRegistrations() {
    var list = (state.channel && state.channel.registrations) || [];
    return list.slice().sort(function (a, b) { return String(b.registeredAt).localeCompare(String(a.registeredAt)); });
  }
  function channelStats() {
    var rs = channelRegistrations();
    var today = todayISO();
    var ym = today.slice(0, 7);
    var since = addDaysISO(today, -6);
    return {
      total: rs.length,
      month: rs.filter(function (r) { return String(r.registeredAt).slice(0, 7) === ym; }).length,
      week: rs.filter(function (r) { return r.registeredAt >= since && r.registeredAt <= today; }).length,
      verifiedEnterprise: rs.filter(function (r) { return r.type === "enterprise" && r.verified; }).length,
      enterprise: rs.filter(function (r) { return r.type === "enterprise"; }).length
    };
  }
  function filterRegistrations(filter) {
    var rs = channelRegistrations();
    var today = todayISO(), ym = today.slice(0, 7), since = addDaysISO(today, -6);
    if (filter === "month") return rs.filter(function (r) { return String(r.registeredAt).slice(0, 7) === ym; });
    if (filter === "week") return rs.filter(function (r) { return r.registeredAt >= since && r.registeredAt <= today; });
    if (filter === "enterprise") return rs.filter(function (r) { return r.type === "enterprise"; });
    if (filter === "verified") return rs.filter(function (r) { return r.type === "enterprise" && r.verified; });
    return rs;
  }
  function weeklyBuckets() {
    var rs = channelRegistrations(), out = [];
    var today = todayISO();
    for (var i = 7; i >= 0; i--) {
      var end = addDaysISO(today, -7 * i);
      var start = addDaysISO(end, -6);
      out.push({
        label: start.slice(5).replace("-", "/"),
        start: start, end: end,
        count: rs.filter(function (r) { return r.registeredAt >= start && r.registeredAt <= end; }).length
      });
    }
    return out;
  }
  function copyText(text) {
    function fallback() {
      try {
        var ta = document.createElement("textarea");
        ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.left = "-9999px";
        document.body.appendChild(ta); ta.select(); document.execCommand("copy"); document.body.removeChild(ta);
      } catch (e) { /* ignore */ }
    }
    try {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).catch(fallback);
      } else fallback();
    } catch (e) { fallback(); }
  }

  /* ══════════════════════ routing ══════════════════════ */
  function parseRoute() {
    var h = (location.hash || "").replace(/^#/, "");
    if (!h) h = "/overview";
    var parts = h.split("?");
    var path = parts[0].replace(/^\/+|\/+$/g, "");
    var q = new URLSearchParams(parts[1] || "");
    var seg = path ? path.split("/") : [];
    if (seg.length === 0) return { name: "overview" };
    if (seg[0] === "signin") return { name: "signin" };
    if (seg[0] === "noaccess") return { name: "noaccess" };
    if (seg[0] === "overview") return { name: "overview" };
    if (seg[0] === "board") return { name: "board" };
    if (seg[0] === "channel") {
      if (seg[1] === "users") return { name: "channelUsers", filter: q.get("filter") || "all" };
      return { name: "channel" };
    }
    if (seg[0] === "needs") {
      if (seg.length === 1) return { name: "needs", status: q.get("status") || "all" };
      if (seg[1] === "new") return { name: "wizard", mode: "new" };
      if (seg[2] === "edit") return { name: "wizard", mode: "edit", id: seg[1] };
      return { name: "detail", id: seg[1] };
    }
    return { name: "overview" };
  }

  /* ══════════════════════ wizard model ══════════════════════ */
  function emptyData() {
    return {
      title: "", category: "", description: "", deadline: "", delivery: "",
      valueAmount: "", currency: "USD", hideBudget: false,
      buyerName: "", buyerType: "", sourceUrl: "", contactEmail: "", notes: "",
      attachments: [],
      consentSource: false, consentReview: false, consentPublish: false
    };
  }
  function newWizard() {
    return { mode: "new", editId: null, step: 1, errors: {}, data: emptyData() };
  }
  function wizardFromDemand(d) {
    var c = d.consents || {};
    return {
      mode: "edit", editId: d.id, step: 1, errors: {},
      data: {
        title: d.title || "", category: d.category || "", description: d.description || "",
        deadline: d.deadline || "", delivery: d.delivery || "",
        valueAmount: d.valueAmount == null ? "" : String(d.valueAmount),
        currency: d.currency || "USD", hideBudget: !!d.hideBudget,
        buyerName: d.buyerName || "", buyerType: d.buyerType || "",
        sourceUrl: d.sourceUrl || "", contactEmail: d.contactEmail || "", notes: d.notes || "",
        attachments: (d.attachments || []).map(function (a) { return { name: a.name, size: a.size || "" }; }),
        consentSource: !!c.source, consentReview: !!c.review, consentPublish: !!c.publish
      }
    };
  }
  function sampleData() {
    return {
      title: "两家公立医院的血液透析机采购",
      category: "医疗设备",
      description: "为累西腓和奥林达的两家公立医院供应、安装并调试 14 台血液透析机及水处理接口。合同包含现场操作培训、24 个月质保，以及每半年一次的预防性维护。",
      deadline: plusDays(46),
      delivery: "巴西 · 伯南布哥州累西腓 & 奥林达",
      valueAmount: "1250000", currency: "BRL", hideBudget: false,
      buyerName: "伯南布哥州卫生厅（Secretaria de Saúde de Pernambuco）",
      buyerType: "州政府",
      sourceUrl: "https://example.gov.br/saude-pe/editais/2026-118",
      contactEmail: "licitacoes@example.gov.br",
      notes: "官方公告于 12 月 22 日发布，技术附件可按需提供。",
      attachments: [{ name: "technical-annex-118.pdf", size: "824 KB" }],
      consentSource: true, consentReview: true, consentPublish: true
    };
  }
  function ensureWizard(route) {
    if (route.mode === "new") {
      if (!state.wizard || state.wizard.mode !== "new") state.wizard = newWizard();
    } else {
      var d = findDemand(route.id);
      if (!d) return;
      if (!state.wizard || state.wizard.mode !== "edit" || state.wizard.editId !== d.id) state.wizard = wizardFromDemand(d);
    }
    if (!state.wizard.step || state.wizard.step < 1 || state.wizard.step > 3) state.wizard.step = 1;
    if (!state.wizard.errors) state.wizard.errors = {};
  }

  function validateWizardStep(step) {
    var d = state.wizard.data, e = {};
    if (step === 1) {
      if (!String(d.title || "").trim()) e.title = "请填写采购需求标题。";
      else if (String(d.title).trim().length < 6) e.title = "标题再具体一些（至少 6 个字）。";
      if (!d.category) e.category = "请选择最匹配的分类。";
      if (!String(d.description || "").trim()) e.description = "请描述采购内容。";
      else if (String(d.description).trim().length < 30) e.description = "请再详细一些（至少 30 个字）。";
      if (!d.deadline) e.deadline = "请选择提交截止时间。";
      else if (d.deadline <= todayISO()) e.deadline = "截止时间必须晚于今天。";
      if (!String(d.delivery || "").trim()) e.delivery = "请填写交付地点。";
      if (String(d.valueAmount || "").trim()) {
        var n = Number(String(d.valueAmount).replace(/,/g, ""));
        if (!isFinite(n) || n <= 0) e.valueAmount = "请输入正数金额，或留空。";
      }
    }
    if (step === 2) {
      if (!String(d.buyerName || "").trim()) e.buyerName = "请填写采购机构名称。";
      if (!d.buyerType) e.buyerType = "请选择采购机构类型。";
      var u = String(d.sourceUrl || "").trim();
      if (!u) e.sourceUrl = "请添加官方公告或信息来源链接。";
      else {
        try {
          var parsed = new URL(u);
          if (!/^https?:$/.test(parsed.protocol)) throw new Error("bad");
        } catch (err) { e.sourceUrl = "请输入有效的 http(s) 链接。"; }
      }
      var em = String(d.contactEmail || "").trim();
      if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) e.contactEmail = "请输入有效的邮箱地址。";
    }
    return e;
  }
  function consentErrors() {
    var d = state.wizard.data, e = {};
    if (!d.consentSource) e.consentSource = "请确认来源声明后继续。";
    if (!d.consentReview) e.consentReview = "请确认知悉审核流程后继续。";
    if (!d.consentPublish) e.consentPublish = "请同意发布方标识说明后继续。";
    return e;
  }
  function dataFromWizard(w) {
    var d = w.data;
    var amount = String(d.valueAmount || "").trim() ? Number(String(d.valueAmount).replace(/,/g, "")) : null;
    return {
      title: String(d.title || "").trim(),
      category: d.category || "",
      description: String(d.description || "").trim(),
      deadline: d.deadline || "",
      delivery: String(d.delivery || "").trim(),
      valueAmount: isFinite(amount) ? amount : null,
      currency: d.currency || "USD",
      hideBudget: !!d.hideBudget,
      buyerName: String(d.buyerName || "").trim(),
      buyerType: d.buyerType || "",
      sourceUrl: String(d.sourceUrl || "").trim(),
      contactEmail: String(d.contactEmail || "").trim(),
      notes: String(d.notes || "").trim(),
      attachments: (d.attachments || []).map(function (a) { return { name: a.name, size: a.size || "" }; }),
      consents: { source: !!d.consentSource, review: !!d.consentReview, publish: !!d.consentPublish }
    };
  }
  function applyWizardToDemand(d, w, now) {
    var data = dataFromWizard(w);
    Object.keys(data).forEach(function (k) { d[k] = data[k]; });
    d.updatedAt = now;
  }
  function createDemandFromWizard(w) {
    var now = todayISO();
    var d = {
      id: "d_" + Date.now().toString(36) + Math.floor(Math.random() * 1000),
      ref: nextRef(),
      title: "", titleZh: "", category: "", description: "",
      buyerName: "", buyerType: "", valueAmount: null, currency: "USD", hideBudget: false,
      deadline: "", delivery: "", sourceUrl: "", contactEmail: "", notes: "", attachments: [],
      consents: { source: false, review: false, publish: false },
      status: "draft", createdAt: now, submittedAt: null, publishedAt: null, updatedAt: now,
      reviewNote: "", timeline: []
    };
    applyWizardToDemand(d, w, now);
    return d;
  }

  function saveDraft(silent) {
    var w = state.wizard;
    if (!w) return;
    var now = todayISO();
    var d = (w.mode === "edit" && w.editId) ? findDemand(w.editId) : null;
    if (!d) {
      d = createDemandFromWizard(w);
      state.demands.unshift(d);
      w.mode = "edit";
      w.editId = d.id;
    } else {
      applyWizardToDemand(d, w, now);
    }
    persist();
    var target = "#/needs/" + d.id + "/edit";
    if (location.hash !== target) history.replaceState(null, "", target);
    renderAll();
    if (!silent) toast("草稿已保存，可随时回来继续编辑。");
  }

  function wizardNext() {
    var w = state.wizard;
    if (!w) return;
    if (w.step === 3) { submitWizard(); return; }
    var errs = validateWizardStep(w.step);
    w.errors = errs;
    if (Object.keys(errs).length) {
      persist();
      renderAll();
      window.scrollTo(0, 0);
      return;
    }
    w.step = Math.min(3, w.step + 1);
    persist();
    renderAll();
    window.scrollTo(0, 0);
  }

  function submitWizard() {
    var w = state.wizard;
    if (!w) return;
    var e1 = validateWizardStep(1), e2 = validateWizardStep(2), ec = consentErrors();
    var errs = Object.assign({}, e1, e2, ec);
    if (Object.keys(errs).length) {
      w.errors = errs;
      if (Object.keys(e1).length) w.step = 1;
      else if (Object.keys(e2).length) w.step = 2;
      else w.step = 3;
      persist(); renderAll(); window.scrollTo(0, 0);
      toast("请先修正标红的字段再提交。", "error");
      return;
    }
    var now = todayISO();
    var d = (w.mode === "edit" && w.editId) ? findDemand(w.editId) : null;
    if (!d) { d = createDemandFromWizard(w); state.demands.unshift(d); }
    var resubmit = d.status === "need_info" || (d.timeline || []).some(function (t) { return t.label === "需修改"; });
    applyWizardToDemand(d, w, now);
    d.status = "under_review";
    d.submittedAt = now;
    d.updatedAt = now;
    d.reviewNote = "";
    if (!Array.isArray(d.timeline)) d.timeline = [];
    d.timeline.push({ label: resubmit ? "重新提交审核" : "提交审核", at: now });
    state.wizard = null;
    persist();
    location.hash = "#/needs/" + d.id;
    renderAll();
    window.scrollTo(0, 0);
    toast("已提交审核，通常会在 1 个工作日内处理。");
  }

  /* ══════════════════════ toasts ══════════════════════ */
  function toast(msg, kind) {
    var root = document.getElementById("toasts");
    if (!root) return;
    var el = document.createElement("div");
    el.className = "toast" + (kind === "error" ? " error" : "");
    el.innerHTML = icon(kind === "error" ? "alert" : "checkCircle", 16) + "<span>" + esc(msg) + "</span>";
    root.appendChild(el);
    setTimeout(function () {
      el.classList.add("leaving");
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, 3600);
  }

  /* ══════════════════════ views: shell ══════════════════════ */
  function shell(route, content) {
    var active = route.name === "detail" ? "needs" : route.name;
    var canPublish = hasCap("publish");
    var canChannel = hasCap("channel");
    var acct = currentAccount();
    var crumbHtml = "";
    if (route.name === "detail") {
      var d = findDemand(route.id);
      crumbHtml = '<a href="#/needs" style="color:var(--muted)">采购需求</a> <span class="sep">/</span> <b>' + (d ? esc(d.ref) : "未找到") + "</b>";
    } else if (route.name === "channelUsers") {
      crumbHtml = '<a href="#/channel" style="color:var(--muted)">我的渠道</a> <span class="sep">/</span> <b>注册用户</b>';
    } else {
      var crumb = "概览";
      if (route.name === "needs") crumb = "采购需求";
      else if (route.name === "wizard") crumb = route.mode === "new" ? "发布需求" : "编辑需求";
      else if (route.name === "board") crumb = "板块资料";
      else if (route.name === "channel") crumb = "我的渠道";
      crumbHtml = "<span>工作区</span><span class='sep'>/</span><b>" + crumb + "</b>";
    }

    var sideTop = "";
    if (canPublish) {
      sideTop += '<div class="side-board">' +
          '<div class="side-board-label">我的板块</div>' +
          '<div class="side-board-top">' + flagBR(24) + '<span class="side-board-name">巴西</span></div>' +
          '<div class="side-board-sector">' + esc(state.board.sector) + '</div>' +
        '</div>';
    }
    if (canChannel) {
      var cs = channelStats();
      sideTop += '<div class="side-board side-channel">' +
          '<div class="side-board-label">我的邀请码</div>' +
          '<div class="side-channel-code">' + esc(state.channel.code) + '</div>' +
          '<div class="side-board-sector">累计邀请注册 ' + cs.total + ' 人</div>' +
        '</div>';
    }

    var navHtml = "";
    if (canPublish) {
      navHtml += '<div class="nav-label">内容发布</div>' +
        '<a class="nav-item' + (active === "overview" ? " active" : "") + '" href="#/overview">' + icon("grid", 18) + '概览</a>' +
        '<a class="nav-item' + (active === "needs" ? " active" : "") + '" href="#/needs">' + icon("file", 18) + '采购需求</a>' +
        '<a class="nav-item' + (active === "board" ? " active" : "") + '" href="#/board">' + icon("building", 18) + '板块资料</a>' +
        '<a class="btn btn-primary publish-cta" href="#/needs/new">' + icon("plus", 17) + '发布需求</a>';
    }
    if (canChannel) {
      navHtml += '<div class="nav-label' + (canPublish ? " nav-label-gap" : "") + '">渠道</div>' +
        '<a class="nav-item' + (active === "channel" ? " active" : "") + '" href="#/channel">' + icon("share", 18) + '我的渠道</a>' +
        '<a class="nav-item' + (active === "channelUsers" ? " active" : "") + '" href="#/channel/users">' + icon("users", 18) + '注册用户</a>';
    }

    var homeHref = canPublish ? "#/overview" : "#/channel";

    return '' +
      '<div class="shell">' +
        '<aside class="sidebar' + (mem.sidebarOpen ? " open" : "") + '" aria-label="主导航">' +
          '<a class="brand" href="' + homeHref + '" aria-label="云境合作伙伴门户首页">' +
            '<span class="brand-mark"><img src="../../logo.png" alt=""></span>' +
            '<span><span class="brand-cn">云境</span><span class="brand-sub">合作伙伴门户</span></span>' +
          '</a>' +
          sideTop +
          '<nav class="nav">' + navHtml + '</nav>' +
          '<div class="sidebar-foot">' +
            '<div class="who">' +
              '<span class="avatar">' + esc(acct.initials) + '</span>' +
              '<span style="min-width:0"><span class="who-name">' + esc(acct.name) + '</span><span class="who-mail">' + esc(acct.email) + '</span><span class="who-role">' + esc(capsLabel(capabilities())) + '</span></span>' +
            '</div>' +
            '<button type="button" class="signout-btn" data-action="signout">' + icon("logout", 15) + '退出登录</button>' +
          '</div>' +
        '</aside>' +
        '<div class="scrim' + (mem.sidebarOpen ? " show" : "") + '" data-action="close-sidebar"></div>' +
        '<div class="main">' +
          '<header class="topbar">' +
            '<button type="button" class="icon-btn mobile-menu" data-action="toggle-sidebar" aria-label="打开导航">' + icon("menu", 20) + '</button>' +
            '<div class="crumb">' + crumbHtml + '</div>' +
            '<div class="top-actions">' +
              '<button type="button" class="env-chip" data-action="toggle-demo" aria-expanded="' + mem.demoOpen + '" title="Demo controls">' + icon("sparkles", 13) + ' 演示控制</button>' +
              '<span class="avatar avatar-sm" title="' + esc(acct.name) + '">' + esc(acct.initials) + '</span>' +
            '</div>' +
          '</header>' +
          '<main class="content">' + content + '</main>' +
        '</div>' +
      '</div>';
  }

  /* ══════════════════════ views: overview ══════════════════════ */
  function viewOverview() {
    var first = (currentAccount().name || "朋友").split(" ")[0];
    var recent = sortedDemands().slice(0, 4);
    var stats = [
      { key: "published", label: "已发布", n: countBy("published"), tone: "teal", ic: "checkCircle", foot: "已在云境上线" },
      { key: "under_review", label: "审核中", n: countBy("under_review"), tone: "blue", ic: "clock", foot: "等待审核" },
      { key: "need_info", label: "需修改", n: countBy("need_info"), tone: "amber", ic: "alert", foot: "待您更新" },
      { key: "draft", label: "草稿", n: countBy("draft"), tone: "slate", ic: "edit", foot: "尚未提交" }
    ];
    return '' +
      '<div class="page-head">' +
        '<div><h1>欢迎回来，' + esc(first) + '</h1><p class="sub">这是您在巴西的采购需求动态。</p></div>' +
        '<div class="page-head-actions"><a class="btn btn-primary" href="#/needs/new">' + icon("plus", 16) + ' 发布需求</a></div>' +
      '</div>' +
      '<section class="overview-hero">' +
        '<div>' +
          '<div class="hero-eyebrow">我的板块</div>' +
          '<div class="hero-title">' + esc(state.board.name) + '</div>' +
          '<div class="hero-sub">关联到 ' + esc(state.publisher.name) + ' · ' + esc(state.board.since) + '起。您发布，云境审核并分发。</div>' +
        '</div>' +
        '<div class="hero-flags">' +
          '<span class="hero-badge"><i></i>板块' + esc(state.board.status) + '</span>' +
          flagBR(74) +
        '</div>' +
      '</section>' +
      '<div class="stats-grid">' +
        stats.map(function (s) {
          return '<a class="stat" href="#/needs?status=' + s.key + '">' +
            '<div class="stat-top"><span class="stat-ic ' + s.tone + '">' + icon(s.ic, 17) + '</span><span class="stat-label">' + s.label + '</span></div>' +
            '<div class="stat-num">' + s.n + '</div>' +
            '<div class="stat-foot"><span>' + s.foot + '</span>' + icon("arrowRight", 15) + '</div>' +
          '</a>';
        }).join('') +
      '</div>' +
      '<div class="overview-grid">' +
        '<section class="card recent-card">' +
          '<div class="card-head"><div><h2>最近采购需求</h2><p>您最新的提交及审核状态。</p></div><a class="link" href="#/needs">查看全部 →</a></div>' +
          recent.map(function (d) {
            return '<a class="recent-row" href="#/needs/' + esc(d.id) + '">' +
              '<div class="recent-main">' +
                '<div class="recent-title">' + esc(d.title) + '</div>' +
                '<div class="recent-meta"><span>' + esc(d.ref) + '</span><span class="dotsep">·</span><span>' + esc(d.category) + '</span></div>' +
              '</div>' +
              '<div class="recent-side">' + statusPill(d.status) + '<span class="recent-when">更新于 ' + fmtDate(d.updatedAt) + '</span></div>' +
            '</a>';
          }).join('') +
        '</section>' +
        '<aside class="side-stack">' +
          (hasCap("channel") ? channelGlanceHtml() : "") +
          '<section class="card side-card">' +
            '<h3>' + icon("sparkles", 16) + ' 审核要点</h3>' +
            '<ul class="tip-list">' +
              '<li>' + icon("check", 14) + '<span>附上官方公告链接，或上传来源文件。</span></li>' +
              '<li>' + icon("check", 14) + '<span>写明数量、服务范围和交付地点。</span></li>' +
              '<li>' + icon("check", 14) + '<span>给供应商留出合理的响应截止时间。</span></li>' +
            '</ul>' +
            '<div class="side-note">大多数需求会在 <strong style="color:var(--ink-2)">1 个工作日</strong>内审核完毕。</div>' +
          '</section>' +
          '<section class="card side-card">' +
            '<h3>' + icon("shield", 16) + ' 发布标识</h3>' +
            '<p class="small muted" style="margin-top:8px">已发布的需求会带有醒目的第三方发布方标识，让供应商清楚信息来源。</p>' +
            '<div class="label-demo"><span class="tag-soft">' + esc(state.publisher.name) + '</span><span class="tag-soft">入驻方发布</span><span class="tag-amber">平台未核验</span></div>' +
            '<div class="side-note">审核通过后，内容将在云境主站展示并分发给供应商。</div>' +
          '</section>' +
        '</aside>' +
      '</div>';
  }

  function channelGlanceHtml() {
    var s = channelStats();
    return '<section class="card side-card channel-glance">' +
      '<h3>' + icon("share", 16) + ' 我的渠道</h3>' +
      '<p class="small muted" style="margin-top:8px">通过您的邀请码注册的用户。</p>' +
      '<div class="glance-grid">' +
        '<div class="glance-cell"><span class="glance-num">' + s.total + '</span><span class="glance-label">累计注册</span></div>' +
        '<div class="glance-cell"><span class="glance-num">' + s.month + '</span><span class="glance-label">本月新增</span></div>' +
      '</div>' +
      '<a class="glance-link" href="#/channel">查看我的渠道 ' + icon("arrowRight", 14) + '</a>' +
    '</section>';
  }

  /* ══════════════════════ views: needs list ══════════════════════ */
  function viewNeeds(route) {
    var status = route.status || "all";
    var tabs = [
      { key: "all", label: "全部" },
      { key: "draft", label: "草稿" },
      { key: "under_review", label: "审核中" },
      { key: "need_info", label: "需修改" },
      { key: "published", label: "已发布" }
    ];
    var list = sortedDemands().filter(function (d) { return status === "all" || d.status === status; });
    var q = mem.search.trim().toLowerCase();
    if (q) {
      list = list.filter(function (d) {
        return [d.title, d.buyerName, d.ref, d.category].join(" ").toLowerCase().indexOf(q) !== -1;
      });
    }
    var rows = list.map(function (d) {
      return '<a class="need-row" href="#/needs/' + esc(d.id) + '">' +
        '<div class="need-main"><div class="need-title">' + esc(d.title) + '</div>' +
        '<div class="need-sub"><span class="ref">' + esc(d.ref) + '</span><span>·</span><span>' + esc(d.category) + '</span></div></div>' +
        '<div class="need-buyer">' + esc(d.buyerName || "—") + '</div>' +
        '<div class="need-date">' + fmtDate(d.deadline) + '<small>' + daysLabel(d.deadline) + '</small></div>' +
        '<div>' + statusPill(d.status) + '</div>' +
        '<div class="need-updated">' + fmtDate(d.updatedAt) + '</div>' +
        '<div class="chev">' + icon("chevronRight", 16) + '</div>' +
      '</a>';
    }).join("");
    var body;
    if (rows) {
      body = '<div class="needs-header"><div>采购需求</div><div>采购机构</div><div>截止时间</div><div>状态</div><div class="col-updated">更新时间</div><div></div></div>' + rows;
    } else {
      body = '<div class="empty-state">' +
        '<div class="empty-ic">' + icon(q ? "search" : "file", 24) + '</div>' +
        '<h3>' + (q ? '没有找到“' + esc(mem.search.trim()) + '”相关的需求' : '这里还没有采购需求') + '</h3>' +
        '<p>' + (q ? '换个关键词，或清空搜索试试。' : '提交采购需求后，会出现在这里。') + '</p>' +
        '<div style="margin-top:16px"><a class="btn btn-primary" href="#/needs/new">' + icon("plus", 16) + ' 发布需求</a></div>' +
      '</div>';
    }
    return '' +
      '<div class="page-head">' +
        '<div><h1>采购需求</h1><p class="sub">您在巴西发布或提交审核的全部采购需求。</p></div>' +
        '<div class="page-head-actions"><a class="btn btn-primary" href="#/needs/new">' + icon("plus", 16) + ' 发布需求</a></div>' +
      '</div>' +
      '<div class="card toolbar">' +
        '<div class="tabs" role="tablist" aria-label="筛选采购需求">' +
          tabs.map(function (t) {
            return '<a class="tab' + (status === t.key ? " active" : "") + '" href="#/needs?status=' + t.key + '" role="tab" aria-selected="' + (status === t.key) + '">' + t.label + ' <span class="cnt">' + countBy(t.key) + '</span></a>';
          }).join('') +
        '</div>' +
        '<div class="search-box">' + icon("search", 16) +
          '<input type="search" data-search placeholder="搜索标题、采购机构或编号" aria-label="搜索采购需求" value="' + esc(mem.search) + '">' +
        '</div>' +
      '</div>' +
      '<div class="card needs-card">' + body + '</div>';
  }

  /* ══════════════════════ views: wizard ══════════════════════ */
  function errorHtml(name) {
    var w = state.wizard;
    if (!w || !w.errors || !w.errors[name]) return "";
    return '<div class="err">' + icon("alert", 13) + " " + esc(w.errors[name]) + "</div>";
  }
  function invalidClass(name) {
    var w = state.wizard;
    return w && w.errors && w.errors[name] ? " invalid" : "";
  }

  function stepIndicator(step) {
    var items = [{ n: 1, label: "需求内容" }, { n: 2, label: "采购方与来源" }, { n: 3, label: "复核并提交" }];
    var html = "";
    items.forEach(function (it, i) {
      var cls = step === it.n ? "active" : (step > it.n ? "done" : "");
      html += '<div class="step ' + cls + '"><span class="step-num">' + (step > it.n ? icon("check", 15) : it.n) + '</span><span class="step-txt">' + it.label + '</span></div>';
      if (i < items.length - 1) html += '<div class="step-line"></div>';
    });
    return '<div class="steps" aria-label="发布进度">' + html + '</div>';
  }

  function wizardAside(step) {
    var boardCard = '<div class="aside-card teal">' +
      '<h4>' + icon("globe", 14) + ' 您的板块</h4>' +
      '<div class="aside-board">' + flagBR(20) + '<span>巴西<span><small>' + esc(state.board.sector) + '</small></span></span></div>' +
      '<p>此需求将提交到 ' + esc(state.publisher.name) + ' 绑定的板块。</p>' +
    '</div>';
    if (step === 1) {
      return '<div class="aside-sticky">' + boardCard +
        '<div class="aside-card"><h4>' + icon("sparkles", 14) + ' 让审核更顺利的小提示</h4><ul>' +
          '<li>' + icon("check", 13) + '<span>写明数量、服务范围，以及报价包含哪些内容。</span></li>' +
          '<li>' + icon("check", 13) + '<span>附上官方来源链接或附件。</span></li>' +
          '<li>' + icon("check", 13) + '<span>预算为选填项，您可以选择不公开。</span></li>' +
        '</ul></div></div>';
    }
    if (step === 2) {
      return '<div class="aside-sticky">' + boardCard +
        '<div class="aside-card"><h4>' + icon("shield", 14) + ' 为什么需要来源</h4>' +
          '<p>审核团队会在发布前核对官方公告或证明文件。清晰的来源有助于更快通过审核。</p>' +
          '<p>附件仅审核团队可见；已发布的需求可链接到原始公告。</p>' +
        '</div></div>';
    }
    return '<div class="aside-sticky">' + boardCard +
      '<div class="aside-card"><h4>' + icon("clock", 14) + ' 接下来会发生什么</h4><ul>' +
        '<li>' + icon("check", 13) + '<span>云境合作伙伴团队会审核您的提交，通常需要 1 个工作日。</span></li>' +
        '<li>' + icon("check", 13) + '<span>审核通过后，需求将在云境主站发布并分发给供应商。</span></li>' +
        '<li>' + icon("check", 13) + '<span>供应商将看到该需求；如需澄清，我们会联系您。</span></li>' +
      '</ul></div></div>';
  }

  function viewWizard() {
    var w = state.wizard;
    if (!w) return "";
    var d = w.data;
    var step = w.step;
    var editing = w.mode === "edit";
    var heading = editing ? "编辑采购需求" : "发布采购需求";
    var sub = editing
      ? "修改内容在重新提交审核前保持私有。"
      : "告诉我们采购什么、谁来采购，以及如何核实这项信息。";
    var content = "";
    if (step === 1) {
      content = '' +
        '<div class="step-heading"><h2>需求内容</h2><p>先填写核心信息，提交前都可以修改。</p></div>' +
        '<div class="form-grid">' +
          '<div class="field full' + invalidClass("title") + '">' +
            '<label for="w-title">标题 <span class="req">*</span></label>' +
            '<input class="inp" id="w-title" type="text" data-wfield="title" maxlength="160" autocomplete="off" placeholder="例如：急诊用便携式超声系统采购" value="' + esc(d.title) + '">' +
            errorHtml("title") +
          '</div>' +
          '<div class="field' + invalidClass("category") + '">' +
            '<label for="w-category">分类 <span class="req">*</span></label>' +
            '<select class="sel" id="w-category" data-wfield="category"><option value="">请选择分类</option>' +
              ['医疗设备', '医疗耗材', '药品', '医疗服务', '实验室耗材', '物流与运输', '能源与电力', 'IT 与数字医疗', '建筑与设施', '其他'].map(function (c) {
                return '<option value="' + esc(c) + '"' + (d.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
              }).join('') +
            '</select>' + errorHtml("category") +
          '</div>' +
          '<div class="field' + invalidClass("deadline") + '">' +
            '<label for="w-deadline">提交截止时间 <span class="req">*</span></label>' +
            '<input class="inp" id="w-deadline" type="date" data-wfield="deadline" value="' + esc(d.deadline) + '">' +
            '<div class="field-hint">供应商可以响应的最后日期。</div>' + errorHtml("deadline") +
          '</div>' +
          '<div class="field full' + invalidClass("description") + '">' +
            '<label for="w-description">描述 <span class="req">*</span></label>' +
            '<textarea class="txa" id="w-description" data-wfield="description" rows="5" placeholder="采购什么？请写明数量、关键要求，以及供应商需要交付的内容。">' + esc(d.description) + '</textarea>' +
            errorHtml("description") +
          '</div>' +
          '<div class="field' + invalidClass("delivery") + '">' +
            '<label for="w-delivery">交付地点 <span class="req">*</span></label>' +
            '<input class="inp" id="w-delivery" type="text" data-wfield="delivery" placeholder="城市、州/省、国家" value="' + esc(d.delivery) + '">' +
            errorHtml("delivery") +
          '</div>' +
          '<div class="field' + invalidClass("valueAmount") + '">' +
            '<label for="w-value">预计金额 <span class="opt">可选</span></label>' +
            '<div class="input-group"><select class="sel" data-wfield="currency" aria-label="币种">' +
              ['USD', 'EUR', 'BRL', 'GBP', 'CNY'].map(function (c) { return '<option value="' + c + '"' + ((d.currency || 'USD') === c ? ' selected' : '') + '>' + c + '</option>'; }).join('') +
            '</select><input class="inp" id="w-value" type="text" inputmode="decimal" data-wfield="valueAmount" placeholder="0.00" value="' + esc(d.valueAmount) + '"></div>' +
            errorHtml("valueAmount") +
            '<label class="optional-toggle"><input type="checkbox" data-wfield="hideBudget"' + (d.hideBudget ? " checked" : "") + '> 对公众隐藏预算</label>' +
          '</div>' +
        '</div>';
    } else if (step === 2) {
      var atts = (d.attachments || []).map(function (a, i) {
        return '<div class="att-item">' + icon("file", 15) + '<span class="att-name">' + esc(a.name) + '</span><span class="att-size">' + esc(a.size || "") + '</span>' +
          '<button type="button" class="att-remove" data-action="remove-att" data-index="' + i + '" aria-label="移除 ' + esc(a.name) + '">' + icon("x", 14) + '</button></div>';
      }).join("");
      content = '' +
        '<div class="step-heading"><h2>采购方与来源</h2><p>谁来采购？审核团队可以在哪里核实？</p></div>' +
        '<div class="form-grid">' +
          '<div class="field full' + invalidClass("buyerName") + '">' +
            '<label for="w-buyer">采购机构 <span class="req">*</span></label>' +
            '<input class="inp" id="w-buyer" type="text" data-wfield="buyerName" placeholder="例如：巴伊亚州卫生厅" value="' + esc(d.buyerName) + '">' +
            errorHtml("buyerName") +
          '</div>' +
          '<div class="field' + invalidClass("buyerType") + '">' +
            '<label for="w-buyertype">机构类型 <span class="req">*</span></label>' +
            '<select class="sel" id="w-buyertype" data-wfield="buyerType"><option value="">请选择机构类型</option>' +
              ['政府部门', '州政府', '市政府', '公立医院', '公立科研机构', '国有企业', '私营企业', '国际组织', '其他'].map(function (c) {
                return '<option value="' + esc(c) + '"' + (d.buyerType === c ? ' selected' : '') + '>' + esc(c) + '</option>';
              }).join('') +
            '</select>' + errorHtml("buyerType") +
          '</div>' +
          '<div class="field' + invalidClass("contactEmail") + '">' +
            '<label for="w-contact">采购联系人邮箱 <span class="opt">可选 · 不公开</span></label>' +
            '<input class="inp" id="w-contact" type="email" data-wfield="contactEmail" placeholder="name@organisation.gov.br" value="' + esc(d.contactEmail) + '">' +
            errorHtml("contactEmail") +
          '</div>' +
          '<div class="field full' + invalidClass("sourceUrl") + '">' +
            '<label for="w-source">来源链接 <span class="req">*</span></label>' +
            '<input class="inp" id="w-source" type="url" data-wfield="sourceUrl" placeholder="https://… 官方公告、门户或通告" value="' + esc(d.sourceUrl) + '">' +
            '<div class="field-hint">公开招标门户、官方公告或其他可核实的来源。</div>' + errorHtml("sourceUrl") +
          '</div>' +
          '<div class="field full">' +
            '<div class="flabel">附件 <span class="opt">可选</span></div>' +
            '<label class="dropzone" for="w-files">' +
              '<span class="dropzone-main"><span class="dropzone-ic">' + icon("upload", 18) + '</span><span><span class="dropzone-title">附上公告、招标文件或附件</span><span class="dropzone-sub">PDF、DOCX、XLSX 或图片 —— 仅演示，文件不会上传。</span></span></span>' +
              '<span class="btn btn-secondary btn-sm" aria-hidden="true">选择文件</span>' +
              '<input id="w-files" type="file" multiple data-wfiles>' +
            '</label>' +
            (atts ? '<div class="att-list">' + atts + '</div>' : '') +
          '</div>' +
          '<div class="field full">' +
            '<label for="w-notes">给审核团队的备注 <span class="opt">可选 · 不公开</span></label>' +
            '<textarea class="txa" id="w-notes" data-wfield="notes" rows="3" placeholder="审核团队需要知道的补充信息。">' + esc(d.notes) + '</textarea>' +
          '</div>' +
        '</div>';
    } else {
      var val = displayValue({ valueAmount: d.valueAmount, currency: d.currency, hideBudget: d.hideBudget });
      content = '' +
        '<div class="step-heading"><h2>复核并提交</h2><p>请核对以下信息，然后提交给云境合作伙伴团队审核。</p></div>' +
        '<div class="review-stack">' +
          '<div class="review-block">' +
            '<div class="review-block-head"><span>需求内容</span><button type="button" class="review-edit" data-action="wizard-goto" data-step="1">' + icon("edit", 13) + ' 编辑</button></div>' +
            '<dl class="review-dl">' +
              '<dt>标题</dt><dd>' + esc(d.title) + '</dd>' +
              '<dt>分类</dt><dd>' + esc(d.category) + '</dd>' +
              '<dt>截止时间</dt><dd>' + fmtDate(d.deadline) + '</dd>' +
              '<dt>交付地点</dt><dd>' + esc(d.delivery) + '</dd>' +
              '<dt>预计金额</dt><dd>' + esc(val) + (d.hideBudget ? ' <span class="opt">（对公众隐藏）</span>' : '') + '</dd>' +
              '<dt>描述</dt><dd style="white-space:pre-wrap">' + esc(d.description) + '</dd>' +
              '<dt>附件</dt><dd>' + ((d.attachments && d.attachments.length) ? d.attachments.map(function (a) { return esc(a.name); }).join('<br>') : '—') + '</dd>' +
            '</dl>' +
          '</div>' +
          '<div class="review-block">' +
            '<div class="review-block-head"><span>采购方与来源</span><button type="button" class="review-edit" data-action="wizard-goto" data-step="2">' + icon("edit", 13) + ' 编辑</button></div>' +
            '<dl class="review-dl">' +
              '<dt>采购机构</dt><dd>' + esc(d.buyerName) + '</dd>' +
              '<dt>机构类型</dt><dd>' + esc(d.buyerType) + '</dd>' +
              '<dt>来源链接</dt><dd>' + esc(d.sourceUrl) + '</dd>' +
              '<dt>采购联系人</dt><dd>' + (d.contactEmail ? esc(d.contactEmail) : '—') + '</dd>' +
              (d.notes ? '<dt>给审核团队的备注</dt><dd>' + esc(d.notes) + '</dd>' : '') +
            '</dl>' +
          '</div>' +
        '</div>' +
        '<div class="consent-box' + (state.wizard && state.wizard.errors && (state.wizard.errors.consentSource || state.wizard.errors.consentReview || state.wizard.errors.consentPublish) ? ' invalid' : '') + '">' +
          '<div class="check-row"><input type="checkbox" id="c-source" data-wfield="consentSource"' + (d.consentSource ? ' checked' : '') + '><label for="c-source">我确认该采购需求真实，且信息来自我认为可靠的来源。</label></div>' +
          '<div class="check-row"><input type="checkbox" id="c-review" data-wfield="consentReview"' + (d.consentReview ? ' checked' : '') + '><label for="c-review">我知悉云境会在发布前审核本次提交，并可能要求修改。</label></div>' +
          '<div class="check-row"><input type="checkbox" id="c-publish" data-wfield="consentPublish"' + (d.consentPublish ? ' checked' : '') + '><label for="c-publish">我同意审核通过后的内容以第三方发布方标识在云境发布。</label></div>' +
          consentErrorHtml() +
        '</div>';
    }
    var isReturned = editing && state.demands.some(function (x) { return x.id === w.editId && x.status === "need_info"; });
    return '' +
      '<div class="wizard-head">' +
        '<div>' +
          '<a class="back-link" href="' + (w.mode === "edit" && w.editId ? "#/needs/" + esc(w.editId) : "#/needs") + '">' + icon("arrowLeft", 15) + ' ' + (w.mode === "edit" && w.editId ? "返回该需求" : "全部采购需求") + '</a>' +
          '<h1>' + heading + '</h1>' +
          '<div class="sub"><span class="wizard-board-chip">' + flagBR(16) + ' ' + esc(state.board.name) + '</span><span>' + sub + '</span></div>' +
        '</div>' +
        '<div class="wizard-head-actions"><span class="saved-chip">' + icon("checkCircle", 15) + ' 进度已保存在此演示中</span></div>' +
      '</div>' +
      (isReturned ? '<div class="callout callout-amber" style="margin-bottom:16px">' + icon("alert", 18) + '<div><div class="callout-t">此前审核要求修改</div><div class="callout-d">请更新下面的字段后重新提交。审核意见可在需求详情页查看。</div></div></div>' : '') +
      '<div class="card wizard-card">' +
        '<form id="wizard-form" data-form="wizard" novalidate>' +
          stepIndicator(step) +
          '<div class="wizard-body">' +
            '<div class="wizard-main">' + content + '</div>' +
            '<aside class="wizard-aside">' + wizardAside(step) + '</aside>' +
          '</div>' +
          '<div class="wizard-foot">' +
            '<div class="wizard-foot-left">' +
              (step > 1 ? '<button type="button" class="btn btn-ghost" data-action="wizard-back">' + icon("arrowLeft", 15) + ' 返回</button>' : '') +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="wizard-save">' + icon("save", 15) + ' 保存草稿</button>' +
              (step === 1 ? '<button type="button" class="sample-link" data-action="wizard-sample">' + icon("sparkles", 14) + ' 填入示例数据</button>' : '') +
            '</div>' +
            '<div class="wizard-foot-right">' +
              (step < 3
                ? '<button type="button" class="btn btn-primary" data-action="wizard-next">继续 ' + icon("arrowRight", 16) + '</button>'
                : '<button type="submit" class="btn btn-primary btn-lg">' + icon("send", 16) + ' 提交审核</button>') +
            '</div>' +
          '</div>' +
        '</form>' +
      '</div>';
  }
  function consentErrorHtml() {
    var w = state.wizard;
    if (!w || !w.errors) return "";
    var keys = ["consentSource", "consentReview", "consentPublish"].filter(function (k) { return w.errors[k]; });
    if (!keys.length) return "";
    return '<div class="err">' + icon("alert", 13) + ' ' + esc(w.errors[keys[0]]) + '</div>';
  }

  /* ══════════════════════ views: channel partner ══════════════════════ */
  function regOverviewRow(r) {
    var initial = String(r.name || "?").slice(0, 1);
    var isEnt = r.type === "enterprise";
    var tag = isEnt && r.verified ? ' <span class="mini-verified">已认证</span>' : '';
    return '<div class="recent-row reg-recent">' +
      '<span class="avatar avatar-soft">' + esc(initial) + '</span>' +
      '<div class="recent-main">' +
        '<div class="recent-title">' + esc(r.name) + tag + '</div>' +
        '<div class="recent-meta">' + esc(isEnt ? (r.company || "企业用户") : "个人用户") + '<span class="dotsep">·</span>' + esc(r.phone) + '</div>' +
      '</div>' +
      '<div class="recent-side"><span class="recent-when">' + fmtDate(r.registeredAt) + '</span><span class="recent-via">' + (r.via === "link" ? "邀请链接" : "邀请码") + '</span></div>' +
    '</div>';
  }

  function viewChannel() {
    var c = state.channel;
    var s = channelStats();
    var regs = channelRegistrations();
    var recent = regs.slice(0, 5);
    var buckets = weeklyBuckets();
    var maxCount = 1;
    buckets.forEach(function (b) { if (b.count > maxCount) maxCount = b.count; });

    var stats = [
      { label: "累计注册人数", n: s.total, tone: "teal", ic: "users", foot: "全部通过邀请注册", href: "#/channel/users?filter=all" },
      { label: "本月新增", n: s.month, tone: "blue", ic: "calendar", foot: "按注册时间统计", href: "#/channel/users?filter=month" },
      { label: "近 7 天新增", n: s.week, tone: "amber", ic: "clock", foot: "最近一周", href: "#/channel/users?filter=week" },
      { label: "已认证企业", n: s.verifiedEnterprise, tone: "slate", ic: "shield", foot: "企业用户共 " + s.enterprise + " 家", href: "#/channel/users?filter=verified" }
    ];

    var trendHtml = '<div class="trend">' + buckets.map(function (b) {
      var h = b.count > 0 ? Math.max(8, Math.round((b.count / maxCount) * 100)) : 2;
      return '<div class="trend-col" title="' + esc(b.start) + " 至 " + esc(b.end) + "：" + b.count + ' 人">' +
        '<span class="trend-count">' + b.count + '</span>' +
        '<div class="trend-track"><div class="trend-bar" style="height:' + h + '%"></div></div>' +
        '<span class="trend-label">' + esc(b.label) + '</span>' +
      '</div>';
    }).join("") + '</div>';

    return '' +
      '<div class="page-head">' +
        '<div><h1>我的渠道</h1><p class="sub">通过您的专属邀请码注册的用户，都记在您的名下。</p></div>' +
        '<div class="page-head-actions"><button type="button" class="btn btn-secondary" data-action="copy-channel-link">' + icon("copy", 15) + ' 复制邀请链接</button></div>' +
      '</div>' +
      '<section class="overview-hero channel-hero">' +
        '<div>' +
          '<div class="hero-eyebrow">渠道商</div>' +
          '<div class="hero-title">邀请伙伴加入云境</div>' +
          '<div class="hero-sub">分享您的专属邀请码或邀请链接，对方完成注册后会自动记在您的名下。</div>' +
        '</div>' +
        '<div class="channel-code-box">' +
          '<div class="channel-code-label">我的邀请码</div>' +
          '<div class="channel-code-row"><span class="channel-code">' + esc(c.code) + '</span>' +
            '<button type="button" class="channel-copy" data-action="copy-channel-code" aria-label="复制邀请码">' + icon("copy", 16) + '</button>' +
          '</div>' +
        '</div>' +
      '</section>' +
      '<div class="stats-grid">' + stats.map(function (st) {
        return '<a class="stat" href="' + st.href + '">' +
          '<div class="stat-top"><span class="stat-ic ' + st.tone + '">' + icon(st.ic, 17) + '</span><span class="stat-label">' + st.label + '</span></div>' +
          '<div class="stat-num">' + st.n + '</div>' +
          '<div class="stat-foot"><span>' + st.foot + '</span>' + icon("arrowRight", 15) + '</div>' +
        '</a>';
      }).join('') + '</div>' +
      '<div class="channel-grid">' +
        '<div class="channel-main">' +
          '<section class="card pad trend-card">' +
            '<div class="card-head" style="margin-bottom:0"><div><h2>近 8 周新增注册</h2><p>每周通过您的邀请码完成注册的人数。</p></div></div>' +
            trendHtml +
          '</section>' +
          '<section class="card recent-card">' +
            '<div class="card-head"><div><h2>最近注册用户</h2><p>通过您的邀请码或邀请链接完成注册的用户。</p></div><a class="link" href="#/channel/users">查看全部 ' + s.total + ' 人 →</a></div>' +
            recent.map(regOverviewRow).join('') +
          '</section>' +
        '</div>' +
        '<aside class="side-stack">' +
          '<section class="card side-card">' +
            '<h3>' + icon("link", 16) + ' 我的邀请链接</h3>' +
            '<div class="invite-link-box">' + esc(c.link) + '</div>' +
            '<button type="button" class="btn btn-primary btn-block" data-action="copy-channel-link">复制邀请链接</button>' +
            '<div class="side-note">也可以直接把邀请码 <b style="color:var(--ink-2)">' + esc(c.code) + '</b> 发给对方，在注册页填写同样有效。</div>' +
          '</section>' +
          '<section class="card side-card">' +
            '<h3>' + icon("shield", 16) + ' 数据口径</h3>' +
            '<ul class="tip-list">' +
              '<li>' + icon("check", 14) + '<span>只统计通过您的邀请码或邀请链接完成注册的用户。</span></li>' +
              '<li>' + icon("check", 14) + '<span>未填写邀请码的自然注册不计入，也不参与结算。</span></li>' +
              '<li>' + icon("check", 14) + '<span>手机号已脱敏展示，仅用于核对邀请结果。</span></li>' +
            '</ul>' +
            '<div class="side-note">演示数据 · 正式环境读取注册归因（users.invite_code）</div>' +
          '</section>' +
        '</aside>' +
      '</div>';
  }

  function regStatusHtml(r) {
    if (r.type !== "enterprise") return '<span class="muted">—</span>';
    return r.verified
      ? '<span class="pill pill-published"><span class="dot"></span>已认证</span>'
      : '<span class="pill pill-draft"><span class="dot"></span>未认证</span>';
  }

  function regRowHtml(r) {
    var initial = String(r.name || "?").slice(0, 1);
    var isEnt = r.type === "enterprise";
    return '<div class="reg-row">' +
      '<div class="reg-user"><span class="avatar avatar-soft">' + esc(initial) + '</span><div class="reg-user-main"><div class="reg-name">' + esc(r.name) + '</div><div class="reg-company">' + esc(isEnt ? (r.company || "企业用户") : "个人用户") + '</div></div></div>' +
      '<div class="reg-phone reg-col-phone"><span class="reg-mlabel">手机号 </span>' + esc(r.phone) + '</div>' +
      '<div class="reg-type"><span class="tag-soft' + (isEnt ? "" : " tag-gray") + '">' + (isEnt ? "企业" : "个人") + '</span></div>' +
      '<div class="reg-date"><span class="reg-mlabel">注册时间 </span>' + fmtDate(r.registeredAt) + '</div>' +
      '<div class="reg-source"><span class="reg-mlabel">来源 </span>' + (r.via === "link" ? "邀请链接" : "邀请码") + '</div>' +
      '<div class="reg-status' + (isEnt ? "" : " is-empty") + '">' + regStatusHtml(r) + '</div>' +
    '</div>';
  }

  function viewChannelUsers(route) {
    var filter = route.filter || "all";
    var s = channelStats();
    var tabs = [
      { key: "all", label: "全部", n: s.total },
      { key: "month", label: "本月", n: s.month },
      { key: "week", label: "近 7 天", n: s.week },
      { key: "enterprise", label: "企业用户", n: s.enterprise },
      { key: "verified", label: "已认证企业", n: s.verifiedEnterprise }
    ];
    if (!tabs.some(function (t) { return t.key === filter; })) filter = "all";
    var list = filterRegistrations(filter);
    var q = (mem.regSearch || "").trim().toLowerCase();
    if (q) {
      list = list.filter(function (r) {
        return [r.name, r.company || "", r.phone, r.registeredAt].join(" ").toLowerCase().indexOf(q) !== -1;
      });
    }
    var rows = list.map(regRowHtml).join("");
    var body;
    if (rows) {
      body = '<div class="reg-header"><div>用户</div><div class="reg-col-phone">手机号</div><div>类型</div><div>注册时间</div><div>来源</div><div>认证状态</div></div>' + rows;
    } else {
      body = '<div class="empty-state">' +
        '<div class="empty-ic">' + icon(q ? "search" : "users", 24) + '</div>' +
        '<h3>' + (q ? '没有找到“' + esc(mem.regSearch.trim()) + '”相关的用户' : '这个筛选下还没有注册用户') + '</h3>' +
        '<p>' + (q ? '换个关键词，或清空搜索试试。' : '把邀请链接分享给伙伴，对方注册成功后就会出现在这里。') + '</p>' +
        (q ? '<div style="margin-top:16px"><button type="button" class="btn btn-secondary" data-action="clear-regsearch">清空搜索</button></div>' : '') +
      '</div>';
    }
    return '' +
      '<div class="page-head">' +
        '<div><h1>注册用户</h1><p class="sub">通过您的邀请码或邀请链接完成注册的用户，共 ' + s.total + ' 人。</p></div>' +
        '<div class="page-head-actions"><button type="button" class="btn btn-secondary" data-action="copy-channel-link">' + icon("copy", 15) + ' 复制邀请链接</button></div>' +
      '</div>' +
      '<div class="card toolbar">' +
        '<div class="tabs" role="tablist" aria-label="筛选注册用户">' +
          tabs.map(function (t) {
            return '<a class="tab' + (filter === t.key ? " active" : "") + '" href="#/channel/users?filter=' + t.key + '" role="tab" aria-selected="' + (filter === t.key) + '">' + t.label + ' <span class="cnt">' + t.n + '</span></a>';
          }).join('') +
        '</div>' +
        '<div class="search-box">' + icon("search", 16) +
          '<input type="search" data-regsearch placeholder="搜索姓名、企业或手机号" aria-label="搜索注册用户" value="' + esc(mem.regSearch || "") + '">' +
        '</div>' +
      '</div>' +
      '<div class="card reg-card">' + body + '</div>' +
      '<p class="reg-footnote">' + icon("info", 13) + ' 仅显示通过您的邀请码或邀请链接注册的用户；未填写邀请码的自然注册不计入。</p>';
  }

  /* ══════════════════════ views: detail ══════════════════════ */
  function viewDetail(route) {
    var d = findDemand(route.id);
    if (!d) {
      return '<div class="empty-state"><div class="empty-ic">' + icon("file", 24) + '</div><h3>找不到该采购需求</h3><p>它可能已在此演示中被移除。</p><div style="margin-top:16px"><a class="btn btn-primary" href="#/needs">返回采购需求</a></div></div>';
    }
    var callout = "";
    if (d.status === "draft") {
      callout = '<div class="callout callout-slate">' + icon("edit", 18) + '<div><div class="callout-t">草稿 — 尚未提交</div><div class="callout-d">只有您能看到此内容。填写完整后即可提交审核。</div></div></div>';
    } else if (d.status === "under_review") {
      callout = '<div class="callout callout-blue">' + icon("clock", 18) + '<div><div class="callout-t">已提交 — 审核中</div><div class="callout-d">云境合作伙伴审核团队正在审核该需求。大多数需求会在 1 个工作日内完成审核。</div></div></div>';
    } else if (d.status === "need_info") {
      callout = '<div class="callout callout-amber">' + icon("alert", 18) + '<div><div class="callout-t">云境要求修改</div><div class="callout-d">' + esc(d.reviewNote || "请查看审核团队的意见并重新提交。") + '</div></div></div>';
    } else if (d.status === "published") {
      callout = '<div class="callout callout-teal">' + icon("checkCircle", 18) + '<div><div class="callout-t">已在云境发布</div><div class="callout-d">该需求已在采购需求广场上线并对供应商可见，同时带有第三方发布方标识。</div></div></div>';
    } else if (d.status === "closed") {
      callout = '<div class="callout callout-slate">' + icon("info", 18) + '<div><div class="callout-t">已关闭</div><div class="callout-d">该需求已不再对供应商可见。</div></div></div>';
    }

    var headActions = "";
    if (d.status === "published") {
      headActions += '<button type="button" class="btn btn-secondary" data-action="open-preview" data-id="' + esc(d.id) + '">' + icon("eye", 15) + ' 查看主站页面</button>';
    }
    if (d.status === "draft" || d.status === "need_info") {
      headActions += '<a class="btn btn-primary" href="#/needs/' + esc(d.id) + '/edit">' + icon("edit", 15) + (d.status === "need_info" ? " 修改并重新提交" : " 继续编辑") + '</a>';
    }

    var attachments = (d.attachments && d.attachments.length)
      ? '<section class="card pad"><div class="section-title">附件</div><div class="att-detail">' +
          d.attachments.map(function (a) { return '<div class="att-item">' + icon("file", 15) + '<span class="att-name">' + esc(a.name) + '</span><span class="att-size">' + esc(a.size || "") + '</span></div>'; }).join('') +
        '</div></section>'
      : '';

    var sourceBlock = d.sourceUrl
      ? '<a class="src-link" href="' + esc(d.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + icon("link", 14) + ' ' + esc(prettyUrl(d.sourceUrl)) + '</a>'
      : '<span class="muted">未提供</span>';

    var timeline = (d.timeline && d.timeline.length)
      ? '<div class="timeline">' + d.timeline.map(function (t) {
          return '<div class="tl-item ' + esc(t.tone || "") + '"><span class="tl-dot"></span><div class="tl-label">' + esc(t.label) + '</div><div class="tl-date">' + fmtDate(t.at) + '</div>' +
            (t.note ? '<div class="tl-note">' + esc(t.note) + '</div>' : '') + '</div>';
        }).join('') + '</div>'
      : '<p class="small muted">暂无动态。保存草稿或提交审核后，这里会记录进展。</p>';

    return '' +
      '<a class="back-link" href="#/needs">' + icon("arrowLeft", 15) + ' 全部采购需求</a>' +
      '<div class="detail-top"><span class="ref">' + esc(d.ref) + '</span><span class="dotsep muted">·</span><span class="small muted">' + esc(d.category) + '</span>' + statusPill(d.status) + '</div>' +
      '<div class="detail-head">' +
        '<div><h1>' + esc(d.title) + '</h1><div class="detail-sub"><span>' + esc(d.buyerName || "未填写采购机构") + '</span><span class="dotsep">·</span><span>' + esc(state.board.country) + '</span></div></div>' +
        '<div class="detail-head-actions">' + headActions + '</div>' +
      '</div>' +
      '<div class="detail-grid">' +
        '<div class="detail-main">' +
          callout +
          '<section class="card pad">' +
            '<div class="facts">' +
              '<div class="fact"><div class="fact-k">预计金额</div><div class="fact-v">' + esc(displayValue(d)) + (d.hideBudget ? '<small>对公众隐藏</small>' : '') + '</div></div>' +
              '<div class="fact"><div class="fact-k">提交截止时间</div><div class="fact-v">' + fmtDate(d.deadline) + '<small>' + daysLabel(d.deadline) + '</small></div></div>' +
              '<div class="fact"><div class="fact-k">交付地点</div><div class="fact-v">' + esc(d.delivery || '—') + '</div></div>' +
              '<div class="fact"><div class="fact-k">分类</div><div class="fact-v">' + esc(d.category || '—') + '</div></div>' +
            '</div>' +
            '<div class="section-title">采购需求</div>' +
            '<p class="prose">' + esc(d.description || '未填写描述。') + '</p>' +
          '</section>' +
          '<section class="card pad">' +
            '<div class="section-title">采购方与来源</div>' +
            '<dl class="kv">' +
              '<dt>采购机构</dt><dd>' + esc(d.buyerName || '—') + '</dd>' +
              '<dt>机构类型</dt><dd>' + (d.buyerType ? esc(d.buyerType) : '<span class="muted">—</span>') + '</dd>' +
              '<dt>来源</dt><dd>' + sourceBlock + '</dd>' +
              '<dt>采购联系人</dt><dd>' + (d.contactEmail ? esc(d.contactEmail) : '<span class="muted">—</span>') + ' <span class="small muted">' + (d.contactEmail ? '· 不公开' : '') + '</span></dd>' +
            '</dl>' +
            (d.notes ? '<div class="section-title sp">给审核团队的备注</div><p class="prose">' + esc(d.notes) + '</p>' : '') +
          '</section>' +
          attachments +
        '</div>' +
        '<aside class="detail-aside">' +
          '<section class="card pad">' +
            '<div class="section-title" style="margin-bottom:12px">动态</div>' + timeline +
          '</section>' +
          '<section class="card pad">' +
            '<div class="publisher-mini"><span class="avatar">' + esc(state.publisher.initials) + '</span><div><div class="pub-name">' + esc(state.publisher.name) + '</div><div class="pub-role">板块运营方 · ' + esc(state.board.country) + '</div></div></div>' +
            '<div class="verified-note">作为第三方内容发布。云境会对每条提交进行发布前审核，但不会独立核实每一项陈述。</div>' +
            '<div class="label-demo"><span class="tag-soft">入驻方发布</span><span class="tag-amber">平台未核验</span></div>' +
          '</section>' +
        '</aside>' +
      '</div>';
  }

  /* ══════════════════════ public page preview modal ══════════════════════ */
  function renderPreview(d) {
    var value = d.hideBudget ? '未公开' : ((d.valueAmount == null || d.valueAmount === '') ? '未说明' : fmtMoney(d.valueAmount, d.currency));
    return '' +
      '<div class="modal-backdrop">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-label="主站展示预览">' +
          '<div class="modal-top">' +
            '<div class="mt-title">' + icon("eye", 16) + ' 主站展示预览 <span class="mt-hint">— 该需求在云境的呈现效果</span></div>' +
            '<button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭预览">' + icon("x", 18) + '</button>' +
          '</div>' +
          '<div class="preview-chrome">' +
            '<div class="pv-bar">' +
              '<span class="pv-logo"><img src="../../logo.png" alt="">云境 · 国际采购平台</span>' +
              '<div class="pv-nav"><span>全球商机</span><span>中标情报</span><span>供应商库</span><span>采购需求</span><span>第三方服务</span></div>' +
            '</div>' +
            '<div class="pv-body">' +
              '<div class="pv-crumb">首页 / 全球商机 / 采购需求 / ' + esc(d.ref) + '</div>' +
              '<div class="pv-tags"><span class="pv-tag">入驻方发布</span><span class="pv-tag warn">平台未核验</span></div>' +
              '<div class="pv-title">' + esc(d.titleZh || d.title) + '</div>' +
              '<div class="pv-sub">发布方：' + esc(state.publisher.name) + ' · 巴西 · ' + esc(d.category) + '</div>' +
              '<div class="pv-facts">' +
                '<div class="pv-fact"><b>采购机构</b><span>' + esc(d.buyerName || '—') + '</span></div>' +
                '<div class="pv-fact"><b>预计金额</b><span>' + esc(value) + '</span></div>' +
                '<div class="pv-fact"><b>截止时间</b><span>' + fmtDate(d.deadline) + '</span></div>' +
                '<div class="pv-fact"><b>交付地点</b><span>' + esc(d.delivery || '—') + '</span></div>' +
              '</div>' +
              '<h3>需求说明</h3>' +
              '<p>' + esc(d.description) + '</p>' +
              '<h3>信息来源</h3>' +
              (d.sourceUrl ? '<p><a class="src-link" href="' + esc(d.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + icon("link", 14) + ' ' + esc(prettyUrl(d.sourceUrl)) + '</a></p>' : '<p class="muted">—</p>') +
              '' +
              '<p class="pv-note"><strong>发布方：' + esc(state.publisher.name) + '</strong> · 本内容由入驻方发布，平台审核仅核查发布规范，不构成对采购需求真实性的确认。</p>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ══════════════════════ views: board ══════════════════════ */
  function viewBoard() {
    return '' +
      '<div class="page-head"><div><h1>板块资料</h1><p class="sub">您的账号获授权发布的板块范围。</p></div></div>' +
      '<div class="board-grid">' +
        '<section class="card pad">' +
          '<div class="board-hero">' + flagBR(58) + '<div><h2>' + esc(state.board.name) + '</h2><p>板块编号 ' + esc(state.board.id) + '</p></div></div>' +
          '<dl>' +
            '<div class="board-row"><dt>国家</dt><dd>' + esc(state.board.country) + '</dd></div>' +
            '<div class="board-row"><dt>行业</dt><dd>' + esc(state.board.sector) + '</dd></div>' +
            '<div class="board-row"><dt>状态</dt><dd><span class="pill pill-published"><span class="dot"></span>' + esc(state.board.status) + '</span></dd></div>' +
            '<div class="board-row"><dt>绑定发布方</dt><dd>' + esc(state.publisher.name) + '</dd></div>' +
            '<div class="board-row"><dt>运营人</dt><dd>' + esc(state.publisher.contact) + '</dd></div>' +
            '<div class="board-row"><dt>加入时间</dt><dd>' + esc(state.board.since) + '</dd></div>' +
          '</dl>' +
        '</section>' +
        '<div class="side-stack">' +
          '<section class="card side-card"><h3>' + icon("shield", 16) + ' 发布范围</h3>' +
            '<p class="small muted" style="margin-top:8px">您的账号只能向此板块发布。每条提交都需经过云境审核后才会出现在主站。</p>' +
            '<div class="side-note">需要更换板块或增加行业？请联系您的云境合作伙伴经理。</div>' +
          '</section>' +
          '<section class="card side-card"><h3>' + icon("info", 16) + ' 内容如何标识</h3>' +
            '<p class="small muted" style="margin-top:8px">已发布的需求会显示发布方名称及“平台未核验”标识，让供应商清楚信息来源。</p>' +
            '<div class="label-demo"><span class="tag-soft">' + esc(state.publisher.name) + '</span><span class="tag-soft">入驻方发布</span><span class="tag-amber">平台未核验</span></div>' +
          '</section>' +
        '</div>' +
      '</div>';
  }

  /* ══════════════════════ views: sign in ══════════════════════ */
  function viewSignin() {
    var sent = mem.loginStep === "sent";
    var email = mem.loginEmail || currentAccount().email;
    var left = '' +
      '<div class="auth-brand">' +
        '<span class="brand-mark"><img src="../../logo.png" alt=""></span>' +
        '<span><span class="brand-cn">云境</span><span class="brand-sub">合作伙伴门户</span></span>' +
      '</div>' +
      '<div class="auth-hero">' +
        '<div class="auth-kicker">仅限邀请的工作区</div>' +
        '<h1>一个入口，管理您的渠道与采购需求。</h1>' +
        '<p>云境合作伙伴门户是板块发布方与渠道商的工作区：发布采购需求、查看邀请注册数据，都在这里。</p>' +
        '<ul class="auth-points">' +
          '<li><span class="pt-ic">' + icon("lock", 14) + '</span> 邀请制账号，由云境合作伙伴团队开通</li>' +
          '<li><span class="pt-ic">' + icon("shield", 14) + '</span> 发布方发布采购需求；渠道商查看邀请注册</li>' +
          '<li><span class="pt-ic">' + icon("globe", 14) + '</span> 触达 200+ 市场的供应商</li>' +
        '</ul>' +
      '</div>';
    var rightBody;
    if (sent) {
      rightBody = '' +
        '<div class="inbox-ic">' + icon("mail", 22) + '</div>' +
        '<h2>请查收邮件</h2>' +
        '<p class="auth-sub">我们已向 <strong style="color:var(--ink)">' + esc(mem.loginEmail) + '</strong> 发送登录链接，链接 15 分钟内有效。</p>' +
        '<div class="auth-form">' +
          '<button type="button" class="btn btn-primary btn-lg btn-block" data-action="demo-signin-link">' + icon("arrowRight", 16) + ' 打开登录链接（演示）</button>' +
          '<button type="button" class="btn btn-ghost btn-block" style="margin-top:8px" data-action="signin-other">换一个邮箱</button>' +
        '</div>' +
        '<div class="auth-demo-hint">演示：点击按钮模拟打开邮件中的安全链接，不会真的发送邮件。</div>' +
        (state.authed ? '<div><a class="auth-back" href="#/overview">' + icon("arrowLeft", 14) + ' 返回工作区（演示）</a></div>' : '');
    } else {
      rightBody = '' +
        '<h2>登录</h2>' +
        '<p class="auth-sub">请使用收到邀请的工作邮箱登录。发布方与渠道商共用此入口。</p>' +
        '<form class="auth-form" data-form="signin" novalidate>' +
          '<div class="field' + (mem.loginError ? ' invalid' : '') + '">' +
            '<label for="signin-email">工作邮箱</label>' +
            '<input class="inp" id="signin-email" name="email" type="email" autocomplete="email" placeholder="name@company.com" value="' + esc(email) + '">' +
            (mem.loginError ? '<div class="err">' + icon("alert", 13) + ' ' + esc(mem.loginError) + '</div>' : '') +
          '</div>' +
          '<button type="submit" class="btn btn-primary btn-lg btn-block">继续 ' + icon("arrowRight", 16) + '</button>' +
        '</form>' +
        '<div class="auth-foot"><strong>仅限邀请。</strong>新合作伙伴账号由云境合作伙伴团队开通。需要开通？请联系您的合作伙伴经理。</div>' +
        '<div class="auth-demo-hint">演示：不会发送邮件。输入任意有效邮箱即可进入模拟收件箱。</div>' +
        (state.authed ? '<div><a class="auth-back" href="#/overview">' + icon("arrowLeft", 14) + ' 返回工作区（演示）</a></div>' : '');
    }
    var accountsHtml = '<div class="auth-demo-accounts">' +
      '<div class="auth-demo-accounts-title">演示账号（点击直接登录）</div>' +
      (state.accounts || []).map(function (a) {
        return '<button type="button" class="auth-account-btn" data-action="demo-login" data-account="' + esc(a.id) + '">' +
          '<span class="avatar avatar-sm">' + esc(a.initials) + '</span>' +
          '<span class="auth-account-main"><span class="auth-account-name">' + esc(a.name) + ' <span class="auth-account-org">' + esc(a.org || "") + '</span></span><span class="auth-account-mail">' + esc(a.email) + '</span></span>' +
          '<span class="auth-account-role">' + esc(capsLabel(capsOfAccount(a))) + '</span>' +
        '</button>';
      }).join('') +
      '<div class="auth-demo-accounts-note">渠道商账号必须绑定渠道商档案；发布账号必须被授予板块权限。没有绑定或授权的账号登录后看不到对应内容。</div>' +
    '</div>';
    return '<div class="auth-page"><div class="auth-left">' + left + '</div><div class="auth-right"><div class="auth-card">' + rightBody + accountsHtml + '</div></div></div>';
  }

  /* ══════════════════════ views: no-access ══════════════════════ */
  function viewNoAccess() {
    var a = currentAccount();
    return '<div class="noaccess-page">' +
      '<div class="noaccess-card">' +
        '<div class="noaccess-brand"><span class="brand-mark"><img src="../../logo.png" alt=""></span><span><span class="brand-cn">云境</span><span class="brand-sub">合作伙伴门户</span></span></div>' +
        '<div class="noaccess-ic">' + icon("lock", 24) + '</div>' +
        '<h1>当前账号暂无可用权限</h1>' +
        '<p class="noaccess-hello">您已登录为 <strong>' + esc(a.name) + '</strong>（' + esc(a.email) + '）。</p>' +
        '<p class="noaccess-desc">这个账号还没有绑定渠道商档案，也没有被授予任何板块，因此看不到渠道商和板块发布的内容。</p>' +
        '<div class="noaccess-actions"><button type="button" class="btn btn-primary" data-action="signout">换个账号登录</button></div>' +
        '<div class="noaccess-note">演示：回到登录页选择不同账号，可以看到发布方、渠道商、双身份和无权限账号分别看到什么。</div>' +
      '</div>' +
    '</div>';
  }

  /* ══════════════════════ demo layers ══════════════════════ */
  function demoPanel() {
    var inReview = state.demands.filter(function (d) { return d.status === "under_review"; });
    var html = '<div class="demo-panel">' +
      '<div class="demo-panel-head"><div><strong>演示控制</strong><span>仅用于演示，不属于产品界面</span></div><button type="button" class="icon-btn" data-action="toggle-demo" aria-label="关闭演示控制">' + icon("x", 17) + '</button></div>' +
      '<div class="demo-section">' +
        '<div class="demo-label">切换演示账号（模拟重新登录）</div>' +
        '<div class="demo-account-list">' +
          (state.accounts || []).map(function (a) {
            var isCur = state.currentAccount === a.id;
            return '<button type="button" class="demo-account-btn' + (isCur ? " active" : "") + '" data-action="demo-login" data-account="' + esc(a.id) + '">' +
              '<span class="avatar avatar-xs">' + esc(a.initials) + '</span>' +
              '<span class="demo-account-main"><span class="demo-account-name">' + esc(a.name) + ' <em>' + esc(a.org || "") + '</em></span><span class="demo-account-role">' + esc(capsLabel(capsOfAccount(a))) + '</span></span>' +
              '<span class="demo-account-check">' + (isCur ? icon("check", 15) : "") + '</span>' +
            '</button>';
          }).join('') +
        '</div>' +
        '<p class="demo-hint">权限由账号绑定决定：要看到「渠道」，账号必须绑定渠道商档案（' + esc(state.channel.code) + '）；要看到「发布」，账号必须被授予板块（' + esc(state.board.id) + '）。没有绑定或授权，就看不到对应内容，直接输入地址也进不去。</p>' +
      '</div>';
    if (hasCap("publish")) {
      html += '<div class="demo-section">' +
          '<div class="demo-label">模拟平台审核</div>' +
          (inReview.length
            ? inReview.map(function (d) {
                return '<div class="demo-item"><div class="demo-item-title">' + esc(d.title) + '</div><div class="demo-item-actions">' +
                  '<button type="button" class="demo-btn ok" data-action="demo-approve" data-id="' + esc(d.id) + '">审核通过</button>' +
                  '<button type="button" class="demo-btn warn" data-action="demo-return" data-id="' + esc(d.id) + '">退回补充</button>' +
                '</div></div>';
              }).join('')
            : '<div class="demo-empty">当前没有待审核的需求。先在「发布需求」里提交一条，再回来模拟审核。</div>') +
          '<p class="demo-hint">通过后状态变为「已发布」，可查看主站展示预览；退回后发布方看到修改意见并可重新提交。</p>' +
        '</div>';
    }
    html += '<div class="demo-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="view-signin">查看登录页</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="reset-demo">' + icon("refresh", 14) + ' 重置演示数据</button>' +
        '</div>' +
      '</div>';
    return html;
  }

  function renderLayers(route) {
    var out = "";
    if (state.authed && route.name !== "signin" && route.name !== "noaccess" && mem.demoOpen) out += demoPanel();
    return out;
  }

  /* ══════════════════════ render ══════════════════════ */
  function renderAll() {
    var route = parseRoute();
    if (!state.authed && route.name !== "signin") {
      history.replaceState(null, "", "#/signin");
      route = parseRoute();
    }
    if (state.authed && route.name !== "signin") {
      var capNow = capabilities();
      if (capNow.length === 0) {
        if (route.name !== "noaccess") { history.replaceState(null, "", "#/noaccess"); route = parseRoute(); }
      } else if (route.name === "noaccess") {
        history.replaceState(null, "", landingHash()); route = parseRoute();
      } else {
        var needsPublish = ["overview", "needs", "wizard", "detail", "board"].indexOf(route.name) !== -1;
        var needsChannel = route.name === "channel" || route.name === "channelUsers";
        if (needsPublish && !hasCap("publish")) { history.replaceState(null, "", "#/channel"); route = parseRoute(); }
        if (needsChannel && !hasCap("channel")) { history.replaceState(null, "", "#/overview"); route = parseRoute(); }
      }
    }
    var html;
    if (route.name === "signin") html = viewSignin();
    else if (route.name === "overview") html = shell(route, viewOverview());
    else if (route.name === "needs") html = shell(route, viewNeeds(route));
    else if (route.name === "wizard") { ensureWizard(route); html = shell(route, viewWizard()); }
    else if (route.name === "detail") html = shell(route, viewDetail(route));
    else if (route.name === "board") html = shell(route, viewBoard());
    else if (route.name === "channel") html = shell(route, viewChannel());
    else if (route.name === "channelUsers") html = shell(route, viewChannelUsers(route));
    else if (route.name === "noaccess") html = viewNoAccess();
    else html = shell(route, viewOverview());
    document.getElementById("app").innerHTML = html;
    var layers = document.getElementById("layers");
    layers.innerHTML = renderLayers(route);
    if (mem.previewId) {
      var pd = findDemand(mem.previewId);
      if (pd) layers.innerHTML += renderPreview(pd);
    }
    var titles = { overview: "概览", needs: "采购需求", wizard: "发布需求", detail: "采购需求详情", board: "板块资料", channel: "我的渠道", channelUsers: "注册用户", signin: "登录", noaccess: "暂无权限" };
    document.title = (titles[route.name] || "合作伙伴门户") + " · 云境合作伙伴门户（Demo）";
  }

  /* ══════════════════════ events ══════════════════════ */
  document.addEventListener("click", function (e) {
    /* clicking the modal backdrop itself closes the preview */
    if (e.target && e.target.classList && e.target.classList.contains("modal-backdrop")) {
      if (mem.previewId) { mem.previewId = null; renderAll(); }
      return;
    }
    var el = e.target.closest ? e.target.closest("[data-action]") : null;
    if (!el) return;
    var action = el.dataset.action;
    var id = el.dataset.id;

    switch (action) {
      case "toggle-sidebar":
        mem.sidebarOpen = !mem.sidebarOpen; renderAll(); break;
      case "close-sidebar":
        mem.sidebarOpen = false; renderAll(); break;
      case "toggle-demo":
        mem.demoOpen = !mem.demoOpen; renderAll(); break;
      case "demo-login": {
        var acc = accountById(el.dataset.account);
        if (!acc) break;
        state.currentAccount = acc.id;
        state.authed = true;
        mem.loginStep = "email"; mem.loginError = ""; mem.loginEmail = "";
        mem.sidebarOpen = false;
        if (capsOfAccount(acc).length === 0) mem.demoOpen = false;
        persist();
        var dest = landingHashForAccount(acc);
        if (location.hash === dest) renderAll(); else location.hash = dest;
        toast("已登录为 " + acc.name + "（" + capsLabel(capsOfAccount(acc)) + "）");
        break;
      }
      case "copy-channel-code":
        copyText(state.channel.code); toast("邀请码已复制：" + state.channel.code); break;
      case "copy-channel-link":
        copyText(state.channel.link); toast("邀请链接已复制。"); break;
      case "clear-regsearch":
        mem.regSearch = ""; renderAll(); break;
      case "signout":
        state.authed = false; mem.loginStep = "email"; mem.loginError = ""; mem.demoOpen = false; persist();
        location.hash = "#/signin"; renderAll(); break;
      case "signin-other":
        mem.loginStep = "email"; mem.loginError = ""; renderAll();
        var em = document.getElementById("signin-email"); if (em) em.focus();
        break;
      case "demo-signin-link": {
        var matched = accountByEmail(mem.loginEmail);
        if (matched) state.currentAccount = matched.id;
        state.authed = true; mem.loginStep = "email"; mem.loginError = ""; persist();
        var destHash = landingHash();
        if (location.hash === destHash) renderAll(); else location.hash = destHash;
        var ca = currentAccount();
        toast("已登录为 " + ca.name + "（" + capsLabel(capabilities()) + "）。");
        break;
      }
      case "view-signin":
        mem.demoOpen = false; mem.loginStep = "email"; mem.loginError = "";
        location.hash = "#/signin"; renderAll(); break;
      case "reset-demo":
        try { localStorage.removeItem(STORE_KEY); } catch (err) {}
        state = seed(); mem.search = ""; mem.regSearch = ""; mem.demoOpen = false; mem.previewId = null; mem.sidebarOpen = false; mem.loginStep = "email"; mem.loginError = ""; mem.loginEmail = "";
        history.replaceState(null, "", "#/overview"); renderAll(); window.scrollTo(0, 0);
        toast("演示数据已重置。"); break;
      case "open-preview":
        mem.previewId = id; renderAll(); break;
      case "close-modal":
        mem.previewId = null; renderAll(); break;
      case "wizard-next":
        wizardNext(); break;
      case "wizard-back":
        if (state.wizard && state.wizard.step > 1) { state.wizard.step--; state.wizard.errors = {}; persist(); renderAll(); window.scrollTo(0, 0); }
        break;
      case "wizard-save":
        saveDraft(); break;
      case "wizard-sample":
        if (state.wizard) { state.wizard.data = sampleData(); state.wizard.errors = {}; persist(); renderAll(); toast("示例数据已填入，确认后即可提交。"); }
        break;
      case "wizard-goto":
        if (state.wizard) { var n = Number(el.dataset.step); if (n >= 1 && n <= 3) { state.wizard.step = n; state.wizard.errors = {}; persist(); renderAll(); window.scrollTo(0, 0); } }
        break;
      case "remove-att":
        if (state.wizard) { var idx = Number(el.dataset.index); if (state.wizard.data.attachments) { state.wizard.data.attachments.splice(idx, 1); persist(); renderAll(); } }
        break;
      case "demo-approve": {
        var da = findDemand(id); if (!da) break;
        da.status = "published"; da.publishedAt = todayISO(); da.updatedAt = todayISO(); da.reviewNote = "";
        if (!Array.isArray(da.timeline)) da.timeline = [];
        da.timeline.push({ label: "已发布", at: todayISO(), tone: "success", note: "审核团队已通过。" });
        persist(); renderAll(); toast("已模拟：审核通过，需求已发布到主站。"); break;
      }
      case "demo-return": {
        var dr = findDemand(id); if (!dr) break;
        dr.status = "need_info"; dr.updatedAt = todayISO();
        dr.reviewNote = "请说明预计交付时间，并附上最新的官方公告。";
        if (!Array.isArray(dr.timeline)) dr.timeline = [];
        dr.timeline.push({ label: "需修改", at: todayISO(), tone: "warning", note: dr.reviewNote });
        persist(); renderAll(); toast("已模拟：审核退回补充。"); break;
      }
      default: break;
    }
  });

  /* close sidebar when clicking a sidebar link (hashchange also resets) */
  document.addEventListener("click", function (e) {
    var a = e.target.closest ? e.target.closest(".sidebar a[href]") : null;
    if (a && mem.sidebarOpen) { mem.sidebarOpen = false; }
  }, true);

  document.addEventListener("submit", function (e) {
    var form = e.target.closest ? e.target.closest("form[data-form]") : null;
    if (!form) return;
    e.preventDefault();
    if (form.dataset.form === "signin") {
      var input = form.querySelector('input[name="email"]');
      var v = input ? input.value.trim() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        mem.loginError = "请输入有效的邮箱地址。";
        renderAll();
        var inp = document.getElementById("signin-email");
        if (inp) { inp.focus(); }
        return;
      }
      mem.loginError = ""; mem.loginEmail = v; mem.loginStep = "sent"; renderAll();
    } else if (form.dataset.form === "wizard") {
      var w = state.wizard; if (!w) return;
      if (w.step === 3) submitWizard(); else wizardNext();
    }
  });

  function updateWizardField(t) {
    var w = state.wizard; if (!w) return;
    var key = t.dataset.wfield;
    if (t.type === "checkbox") w.data[key] = t.checked; else w.data[key] = t.value;
    if (w.errors && w.errors[key]) {
      delete w.errors[key];
      var field = t.closest(".field");
      if (field) {
        field.classList.remove("invalid");
        var errNode = field.querySelector(".err");
        if (errNode) errNode.remove();
      }
      if (key.indexOf("consent") === 0) {
        var box = t.closest(".consent-box");
        if (box) {
          box.classList.remove("invalid");
          var boxErr = box.querySelector(":scope > .err");
          if (boxErr) boxErr.remove();
        }
      }
    }
    persist();
  }

  document.addEventListener("input", function (e) {
    var t = e.target;
    if (!t || !t.matches) return;
    if (t.matches("[data-wfield]")) { updateWizardField(t); return; }
    if (t.matches("[data-search]")) {
      mem.search = t.value;
      var pos = t.selectionStart == null ? t.value.length : t.selectionStart;
      renderAll();
      var again = document.querySelector("[data-search]");
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (err) {} }
      return;
    }
    if (t.matches("[data-regsearch]")) {
      mem.regSearch = t.value;
      var pos2 = t.selectionStart == null ? t.value.length : t.selectionStart;
      renderAll();
      var again2 = document.querySelector("[data-regsearch]");
      if (again2) { again2.focus(); try { again2.setSelectionRange(pos2, pos2); } catch (err) {} }
    }
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (!t || !t.matches) return;
    if (t.matches("[data-wfield]")) { updateWizardField(t); return; }
    if (t.matches("[data-wfiles]") && state.wizard) {
      var files = Array.prototype.slice.call(t.files || []);
      if (!files.length) return;
      state.wizard.data.attachments = (state.wizard.data.attachments || []).concat(files.map(function (f) { return { name: f.name, size: fileSize(f.size) }; }));
      persist(); renderAll();
      toast("已添加 " + files.length + " 个文件（仅演示，不会真正上传）。");
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (mem.previewId) { mem.previewId = null; renderAll(); }
      else if (mem.demoOpen) { mem.demoOpen = false; renderAll(); }
      else if (mem.sidebarOpen) { mem.sidebarOpen = false; renderAll(); }
    }
  });

  window.addEventListener("hashchange", function () {
    mem.sidebarOpen = false;
    mem.previewId = null;
    renderAll();
    window.scrollTo(0, 0);
  });

  /* ══════════════════════ boot ══════════════════════ */
  if (!location.hash) history.replaceState(null, "", state.authed ? landingHash() : "#/signin");
  renderAll();
})();
