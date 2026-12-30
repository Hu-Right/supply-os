/**
 * 主站 RFQ 向导的中国语词包（原样复制自主站 zh/procurement.json + zh/ui.json）。
 * 子站当前只有一个中文界面，不复刻主站 i18next 多语言运行时。
 */
import procurement from "./locales/zh/procurement.json";
import ui from "./locales/zh/ui.json";

const DICT: Record<string, string> = {
  ...(procurement as Record<string, string>),
  ...(ui as Record<string, string>),
};

export function translate(key: string, params?: Record<string, string | number>): string {
  let text = DICT[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      // 主站 i18next 配置的插值是单花括号；兼容常见双花括号写法。
      text = text.split(`{{${k}}}`).join(String(v)).split(`{${k}}`).join(String(v));
    }
  }
  return text;
}

export function useLocale() {
  return {
    locale: "zh",
    localeDir: "ltr" as const,
    switching: false,
    t: translate,
    setLocale: async () => undefined,
  };
}
