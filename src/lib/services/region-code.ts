/**
 * 行政区划代码（GB/T 2260）解析
 *
 * @module lib/services/region-code
 * @description supplier 的 region_code（单列，GB/T 2260 六位，最深已知层级）；
 *              展示时经这里还原为名称，写入时把名称转成代码。
 *              数据源：src/shared/data/china-regions.json（由民政部行政区划整理，
 *              省级 31 / 地级 370 / 区县 2942；不含港澳台）。
 *              兼容旧值：非 6 位数字（历史中文名）原样返回，便于迁移期与外部同步过渡。
 */
import regions from "@/shared/data/china-regions.json";

interface RegionRow {
  code: string;
  name: string;
  short?: string;
}
interface CityRow extends RegionRow {
  provinceCode: string;
}
interface DistrictRow {
  code: string;
  name: string;
  cityCode: string;
}

const provinces = regions.provinces as RegionRow[];
const cities = regions.cities as CityRow[];
const districts = regions.districts as DistrictRow[];

const provinceByCode = new Map(provinces.map((p) => [p.code, p]));
const cityByCode = new Map(cities.map((c) => [c.code, c]));
const districtByCode = new Map(districts.map((d) => [d.code, d]));

const provinceByName = new Map<string, RegionRow>();
for (const p of provinces) {
  provinceByName.set(p.name, p);
  provinceByName.set(p.short ?? p.name, p);
}
const cityByName = new Map<string, CityRow>();
for (const c of cities) {
  cityByName.set(`${c.provinceCode}|${c.name}`, c);
  cityByName.set(`${c.provinceCode}|${c.short ?? c.name}`, c);
}
const districtByName = new Map<string, DistrictRow>();
for (const d of districts) {
  const city = cityByCode.get(d.cityCode);
  if (!city) continue;
  districtByName.set(`${city.provinceCode}|${d.name}`, d);
}

const SIX_DIGITS = /^\d{6}$/;

/** 6 位码 → 省级名称；旧中文名原样返回；空值返回空串 */
export function provinceNameOf(value: string | null | undefined): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (!SIX_DIGITS.test(v)) return v;
  return provinceByCode.get(`${v.slice(0, 2)}0000`)?.name ?? v;
}

/** 6 位码 → 市级名称；旧中文名原样返回；空值返回空串 */
export function cityNameOf(value: string | null | undefined): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (!SIX_DIGITS.test(v)) return v;
  if (v.endsWith("0000")) return "";
  const direct = cityByCode.get(v);
  if (direct) return direct.name;
  return cityByCode.get(`${v.slice(0, 4)}00`)?.name ?? v;
}

/** 6 位码 → 区县名称；旧中文名原样返回；空值返回空串 */
export function districtNameOf(value: string | null | undefined): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (!SIX_DIGITS.test(v)) return v;
  return districtByCode.get(v)?.name ?? "";
}

/** 名称/代码 → 6 位省级码；无法识别返回 null */
export function provinceCodeOf(value: string | null | undefined): string | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (SIX_DIGITS.test(v)) return provinceByCode.has(v) ? v : null;
  const hit = provinceByName.get(v) ?? provinceByName.get(v.replace(/(省|市|自治区)$/u, ""));
  return hit?.code ?? null;
}

/** 名称/代码 → 6 位市级码（可由 provinceCode 限定同名城市）；无法识别返回 null */
export function cityCodeOf(
  value: string | null | undefined,
  provinceCode?: string | null,
): string | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (SIX_DIGITS.test(v)) return cityByCode.has(v) ? v : null;
  if (provinceCode) {
    const hit = cityByName.get(`${provinceCode}|${v}`)
      ?? cityByName.get(`${provinceCode}|${v.replace(/(市|地区|盟|自治州)$/u, "")}`);
    if (hit) return hit.code;
  }
  for (const c of cities) {
    if (c.name === v || c.short === v) return c.code;
  }
  return null;
}

/** 名称/代码 → 6 位区县码；无法识别返回 null */
export function districtCodeOf(
  value: string | null | undefined,
  provinceCode?: string | null,
): string | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (SIX_DIGITS.test(v)) return districtByCode.has(v) ? v : null;
  if (provinceCode) {
    const hit = districtByName.get(`${provinceCode}|${v}`);
    if (hit) return hit.code;
  }
  for (const d of districts) {
    if (d.name === v) return d.code;
  }
  return null;
}

/**
 * 展示用「省 · 市」：代码还原名称；旧值原样；缺省回落空串。
 * 仅市为空时回落省名，避免页面出现 "—"。
 */
export function regionDisplayOf(
  province: string | null | undefined,
  city: string | null | undefined,
): string {
  const p = provinceNameOf(province);
  const c = cityNameOf(city);
  return [p, c].filter(Boolean).join(" · ");
}

/** 表单三段（省/市/区县名称或代码）→ 单列 region_code（最深已知层级） */
export function composeRegionCode(
  province: string | null | undefined,
  city: string | null | undefined,
  district?: string | null | undefined,
): string | null {
  const p = provinceCodeOf(province);
  const d = district ? districtCodeOf(district, p) : null;
  if (d) return d;
  if (city) {
    const c = cityCodeOf(city, p);
    if (c) return c;
    // city 字段里可能是县级市/区县名（如昆山），落到区县码
    const cd = districtCodeOf(city, p);
    if (cd) return cd;
  }
  return p;
}

/** 单列 region_code → 三级名称（用于展示；缺层返回空串） */
export function regionLevelsOf(value: string | null | undefined): {
  province: string;
  city: string;
  district: string;
} {
  return {
    province: provinceNameOf(value),
    city: cityNameOf(value),
    district: districtNameOf(value),
  };
}

