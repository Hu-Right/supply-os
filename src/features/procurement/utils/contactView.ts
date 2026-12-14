/**
 * 公告联系人展示归一化
 *
 * @module features/procurement/utils/contactView
 * @description `notice.contacts` 是抓取侧写入的 JSON 列，字段类型不受本仓库约束：
 *              线上已出现 `role` 为数字（抽取侧角色枚举码）、`name`/`email` 为 null、
 *              整列不是数组（字符串 / 空）等情况。直接 `(value || "").trim()` 会在
 *              数字/对象上抛 `TypeError: ...trim is not a function`，把整页打进路由
 *              错误边界（2026-12-14 线上：NEA/DCSD/PMD/ICB-083/84-02）。
 *              这里把任意 JSON 收敛成可展示的字符串视图，非字符串值一律视为缺失。
 */

/** 联系人展示视图：所有字段保证是字符串（缺失为空串） */
export interface ContactView {
  name: string;
  role: string;
  email: string;
  phone: string;
  /** 无结构字段时的原文兜底（字符串形态的联系人 / raw_text） */
  raw: string;
}

const EMPTY_CONTACT: ContactView = { name: "", role: "", email: "", phone: "", raw: "" };

/** 文本字段：字符串去首尾空白；数字可安全转字符串（电话等），其余类型视为缺失 */
function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/**
 * 角色/职位字段：只认字符串。
 * 数字是抽取侧的角色枚举码（1/5…），直接回显会显示成「· 1」误导用户，
 * 本仓库没有该枚举的语义映射，按缺失处理。
 */
function asLabel(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 单条联系人（对象或字符串）→ 展示视图；无法识别的值返回空视图 */
export function toContactView(item: unknown): ContactView {
  if (typeof item === "string") return { ...EMPTY_CONTACT, raw: item.trim() };
  if (!item || typeof item !== "object" || Array.isArray(item)) return { ...EMPTY_CONTACT };
  const c = item as Record<string, unknown>;
  return {
    name: asText(c.name) || asText(c.organization) || asText(c.org),
    role: asLabel(c.role) || asLabel(c.title),
    email: asText(c.email),
    phone: asText(c.phone) || asText(c.telephone) || asText(c.mobile),
    // `raw` 是本函数自己的输出字段：二次归一（适配层 → 展示层）时保持不变
    raw: asText(c.raw_text) || asText(c.rawText) || asText(c.raw),
  };
}

/** `contacts` 列 → 数组（兼容 JSON 字符串；其它形态返回空数组） */
function parseContacts(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * 联系人列 → 去重后的展示视图。
 * 去重口径与旧实现一致：邮箱 → 电话 → 姓名 → 原文，任一可展示即保留。
 */
export function toContactViews(raw: unknown): ContactView[] {
  const seen = new Set<string>();
  const views: ContactView[] = [];
  for (const item of parseContacts(raw)) {
    const view = toContactView(item);
    const key = (view.email || view.phone || view.name || view.raw).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    views.push(view);
  }
  return views;
}
