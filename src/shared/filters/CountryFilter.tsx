/**
 * 增强版国家筛选组件（搜索框 + 自动下拉）
 * @module shared/filters/CountryFilter
 */
import { Search, X } from "lucide-react";
import { useLocale } from "@/core/i18n";
import { useCountryFilter } from "./useCountryFilter";
import { CountryDropdown } from "./CountryDropdown";

export interface CountryFilterItem {
  /**
   * ISO2 码：筛选值与 URL 参数的唯一键（服务端 `/api/notices/countries` 必备字段）。
   * 2026-12-05 起为必填——国家名不再参与筛选，只用于展示。
   */
  code: string;
  /** canonical 英文标准名，仅供展示与搜索匹配 */
  country: string;
  count: number;
}

export interface CountryFilterProps {
  countries: CountryFilterItem[];
  value: string;
  onChange: (country: string) => void;
  locale?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  noResultsText?: string;
  className?: string;
  /** 内部 input 的 id（外置 label 的 htmlFor 指向它，2026-10-30 a11y） */
  id?: string;
  /** 内部 input 的 aria-label（视觉 label 不在组件内部时的读屏文案） */
  ariaLabel?: string;
}

export function CountryFilter({
  countries,
  value,
  onChange,
  locale = "en",
  placeholder = "All countries",
  noResultsText,
  className = "",
  id,
  ariaLabel,
}: CountryFilterProps) {
  const { t } = useLocale();
  const resolvedNoResults: string = noResultsText ?? t("filterNoMatchCountries");
  const {
    containerRef,
    inputRef,
    showDropdown,
    visible,
    inputValue,
    handleSelect,
    handleClear,
    handleFocus,
    handleBlur,
    setQuery,
    setFocused,
  } = useCountryFilter({ countries, value, onChange, locale, placeholder });

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          id={id}
          value={inputValue}
          onChange={(e) => {
            setQuery(e.target.value);
            setFocused(true);
          }}
          onFocus={handleFocus}
          onBlur={handleBlur}
          placeholder={placeholder}
          aria-label={ariaLabel}
          dir="auto"
          aria-haspopup="listbox"
          aria-expanded={showDropdown}
          className="w-full ps-9 pe-8 py-2.5 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-900 placeholder:text-slate-400 focus:ring-1 focus:ring-teal-500 focus:border-teal-500 transition-colors"
        />
        {(value || inputValue) && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClear}
            className="absolute end-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-200 transition-colors"
            aria-label={t("filterClearCountry")}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {showDropdown && (
        <CountryDropdown
          visible={visible}
          placeholder={placeholder}
          value={value}
          locale={locale}
          onSelect={handleSelect}
          noResultsText={resolvedNoResults}
        />
      )}
    </div>
  );
}

CountryFilter.displayName = "CountryFilter";
