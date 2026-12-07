import { describe, it, expect } from "vitest";
import { toSimplified } from "@/lib/utils/zh-convert";

describe("zh-convert 繁转简", () => {
  it("繁体标题转简体", () => {
    expect(toSimplified("資訊作業整合平臺暨附屬設施")).toBe("资讯作业整合平台暨附属设施");
    expect(toSimplified("市定古蹟臺北市政府舊廈")).toBe("市定古迹台北市政府旧厦");
  });

  it("简体输入幂等", () => {
    const s = "采购公告：信息化平台建设";
    expect(toSimplified(s)).toBe(s);
  });

  it("含假名/谚文的文本不处理", () => {
    expect(toSimplified("東北地整 ゆざわ 大口区")).toBe("東北地整 ゆざわ 大口区");
    expect(toSimplified("내손애(愛)행복센터")).toBe("내손애(愛)행복센터");
  });

  it("中文里的「・」分隔符不阻止繁转简", () => {
    expect(toSimplified("屏東縣鹽埔鄉「羊光漫漫・璀璨鹽埔」燈飾裝置")).toBe("屏东县盐埔乡「羊光漫漫・璀璨盐埔」灯饰装置");
  });

  it("null/空值安全", () => {
    expect(toSimplified(null)).toBeNull();
    expect(toSimplified(undefined)).toBeNull();
    expect(toSimplified("")).toBe("");
  });
});
