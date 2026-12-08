/**
 * 英文国家名 → 中文名映射（运行时从服务端获取，消除前后端数据漂移）
 * English Country Name → Chinese Name Mapping (fetched from server at runtime)
 *
 * @module shared/data/countryNames
 * @description E3 优化（详见《深度技术分析报告》§E3）：
 *   服务端 `server/data/countryNames.ts` 为唯一事实来源，
 *   前端通过 `/api/catalog/country-name-map` 端点获取映射数据并缓存。
 *   应用启动时调用 `initCountryNames()` 预加载，未初始化时函数优雅降级（返回原文）。
 */

import { api } from "@/core/http";

// ── 运行时缓存（由 initCountryNames 填充）──
let _countryNameZh: Record<string, string> = {};
let _regionNameZh: Record<string, string> = {};
let _zhToEn: Record<string, string> = {};
let _initialized = false;

/**
 * localStorage 兜底键：每次拉取成功后持久化最近一份映射，
 * 启动拉取失败（端点抖动/网络故障）时用上一次的成功数据顶上——
 * 只要成功拉过一次的用户不再看到国家名降级成英文/码。
 */
const LS_KEY = "country-name-map:v1";

type CountryMaps = { countries: Record<string, string>; regions: Record<string, string>; zhToEn: Record<string, string> };

function readLsFallback(): CountryMaps | null {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CountryMaps>;
    if (!parsed.countries || typeof parsed.countries !== "object") return null;
    return { countries: parsed.countries, regions: parsed.regions || {}, zhToEn: parsed.zhToEn || {} };
  } catch {
    return null; // JSON 损坏/存储被禁：按无兜底处理
  }
}

function writeLsFallback(data: CountryMaps): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {
    // 存储满/隐私模式：放弃持久化，内存缓存照常工作
  }
}

/**
 * 初始化国家名映射数据（应用启动时调用一次）
 * 从服务端 API 获取映射并缓存；成功后持久化进 localStorage（2026-10-31 兜底）。
 * 失败时静默降级——优先用上一次成功的 localStorage 快照，连兜底都没有才返回英文原文。
 */
export async function initCountryNames(): Promise<void> {
  if (_initialized) return;
  try {
    const data = await api<CountryMaps>("/api/catalog/country-name-map");
    _countryNameZh = data.countries || {};
    _regionNameZh = data.regions || {};
    _zhToEn = data.zhToEn || {};
    writeLsFallback({ countries: _countryNameZh, regions: _regionNameZh, zhToEn: _zhToEn });
    _initialized = true;
  } catch {
    // 接口失败：先试 localStorage 上一次成功快照，连兜底都没有才留空（返回英文原文）
    const fallback = readLsFallback();
    if (fallback) {
      _countryNameZh = fallback.countries;
      _regionNameZh = fallback.regions;
      _zhToEn = fallback.zhToEn;
      _initialized = true;
    }
  }
}

/**
 * SSR 快照注入（2026-11-27 水合修复）：服务端组件在渲染前把映射灌进共享缓存，
 * 并经 RSC props 把同一份快照带给客户端首帧 —— 两侧首渲染输出逐字一致。
 *
 * 背景：本模块的映射是纯客户端运行时缓存（initCountryNames 只在浏览器跑），
 * 服务端 map 恒为空 → SSR 渲染 "Kenya"、客户端首帧渲染 "肯尼亚" → 每次首屏
 * 必然水合失败（React 整树重建），时序撞上翻页交互时列表会成为弃树（页码变、数据僵死）。
 * 故意不置 _initialized：客户端挂载后 initCountryNames 仍刷新一次，服务端快照只兜首帧。
 */
export function hydrateCountryNames(maps: Partial<CountryMaps> | undefined | null): void {
  if (!maps) return;
  _countryNameZh = maps.countries || {};
  _regionNameZh = maps.regions || {};
  _zhToEn = maps.zhToEn || {};
}

// ── 工具函数（纯逻辑，不依赖映射数据）──
// 注：cleanCountryRaw 的唯一实现在 lib/services/country/clean（强版：含 JSON 串/HTML 实体/
// 括号/下划线归一）。本文件曾有一份只剥前缀的弱版同名函数，零消费方，2026-10-31 删除——
// 国家清洗不在此处重复实现，写时归一统一走强版。

// ── 内部辅助函数 ──

/** 按国家名查中文（先精确、后大小写不敏感），未命中返回 null */
function matchCountryZh(name: string): string | null {
  if (_countryNameZh[name]) return _countryNameZh[name];
  const lower = name.toLowerCase();
  for (const [key, val] of Object.entries(_countryNameZh)) {
    if (key.toLowerCase() === lower) return val;
  }
  return null;
}

/** 按区域名查中文（大小写不敏感），未命中返回 null */
function matchRegionZh(region: string): string | null {
  if (_regionNameZh[region]) return _regionNameZh[region];
  const lower = region.toLowerCase();
  for (const [key, val] of Object.entries(_regionNameZh)) {
    if (key.toLowerCase() === lower) return val;
  }
  return null;
}

/**
 * 解析 "国家, 区域" 形式的区域值（如 "Canada, British Columbia"）。
 * 兼容国家在前与区域在前后两种顺序；国家部分必须可译，否则返回 null 回退原文。
 * 区域未收录时保留英文置于括号内，保证不再整条纯英文展示。
 */
function resolveRegionDisplayName(value: string): string | null {
  const parts = value.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  // 国家在前："Canada, British Columbia"
  const countryFirst = matchCountryZh(parts[0]);
  if (countryFirst) {
    const region = parts.slice(1).join(", ");
    return `${countryFirst}（${matchRegionZh(region) ?? region}）`;
  }
  // 区域在前："British Columbia, Canada"
  const last = parts[parts.length - 1];
  const countryLast = matchCountryZh(last);
  if (countryLast) {
    const region = parts.slice(0, -1).join(", ");
    return `${countryLast}（${matchRegionZh(region) ?? region}）`;
  }
  return null;
}

// ── 导出函数（接口不变，实现改为使用运行时缓存）──

/**
 * 获取国家的显示名
 * @param englishName 英文国家名（数据库原始值）
 * @param locale 当前语言环境
 * @returns 中文环境下返回中文名（含区域值解析），其他语言回退英文原名
 */
export function getCountryDisplayName(englishName: string, locale: string): string {
  const isIso2 = /^[A-Za-z]{2}$/.test(englishName);
  // ISO2 → 中文优先走 Intl：服务端没有运行时映射、客户端首帧有映射时，
  // 两侧会渲染出不同国名，触发 React 水合失败（首页热门商机实测）。
  if (locale === "zh" && isIso2) {
    const zhName = new Intl.DisplayNames(["zh"], { type: "region" }).of(englishName.toUpperCase());
    if (zhName) return zhName;
  }
  const raw = isIso2
    ? (new Intl.DisplayNames(["en"], { type: "region" }).of(englishName.toUpperCase()) ?? englishName)
    : englishName;
  if (locale !== "zh") {
    // ZZ 保留码（notice-core MULTI_REGION_COUNTRY_CODE）：跨国/区域采购，Intl 不收录
    return raw === "ZZ" ? "Multi-Country / Regional" : raw;
  }
  // 特殊值：跨国采购
  if (raw === "Multiple destinations") return "多国";
  // ZZ 保留码：多国/区域项目（构建层 region 命中而无单一国家时落此码）
  if (raw === "ZZ") return "多国/区域";
  // 先精确匹配
  if (_countryNameZh[raw]) return _countryNameZh[raw];
  // 大小写不敏感匹配（处理 "america" → "美国" 等）
  const matched = matchCountryZh(raw);
  if (matched) return matched;
  // "国家, 区域" 值拆分解析（如 "Canada, British Columbia" → "加拿大（不列颠哥伦比亚）"）
  return resolveRegionDisplayName(raw) ?? raw;
}

/**
 * 获取国家的英文原名（用于中文环境下显示英文辅助信息）
 * 支持数据库原始值、中文名、英文标准名等多种输入
 */
export function getCountryEnglishName(rawName: string): string {
  // Step 1: 如果是数据库原始值，先归一化到中文名
  const zhName = _countryNameZh[rawName];
  if (zhName) {
    // Step 2: 中文名反查英文标准名
    return _zhToEn[zhName] ?? zhName;
  }
  // Step 3: 大小写不敏感匹配
  const lower = rawName.toLowerCase();
  for (const [key, zh] of Object.entries(_countryNameZh)) {
    if (key.toLowerCase() === lower) {
      return _zhToEn[zh] ?? zh;
    }
  }
  // Step 4: 如果已经是英文标准名，直接返回
  return rawName;
}

