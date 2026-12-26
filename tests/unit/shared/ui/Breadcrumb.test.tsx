import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { Breadcrumb } from "@/shared/ui/Breadcrumb";

describe("Breadcrumb", () => {
  it("渲染导航链接，并只把最后一项标记为当前页", () => {
    render(
      <Breadcrumb
        items={[
          { label: "首页", href: "/" },
          { label: "全球商机", href: "/procurement" },
          { label: "公告 #42", title: "完整公告标题" },
        ]}
      />,
    );

    const nav = screen.getByRole("navigation", { name: "面包屑" });
    expect(within(nav).getByRole("link", { name: "首页" })).toHaveAttribute("href", "/");
    expect(within(nav).getByRole("link", { name: "全球商机" })).toHaveAttribute(
      "href",
      "/procurement",
    );

    const current = within(nav).getByText("公告 #42").closest('[aria-current="page"]');
    expect(current).not.toBeNull();
    expect(current).toHaveAttribute("aria-current", "page");
    expect(current).toHaveAttribute("title", "完整公告标题");
    expect(within(nav).queryByRole("link", { name: "公告 #42" })).not.toBeInTheDocument();
  });

  it("支持英文 aria-label，当前项即使带 href 也不渲染成链接", () => {
    render(
      <Breadcrumb
        ariaLabel="Breadcrumb"
        items={[
          { label: "Home", href: "/" },
          { label: "Suppliers", href: "/supplier" },
          { label: "Example Co.", href: "/supplier/1" },
        ]}
      />,
    );

    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(nav).getByRole("link", { name: "Suppliers" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Example Co." })).not.toBeInTheDocument();
    expect(
      within(nav).getByText("Example Co.").closest('[aria-current="page"]'),
    ).not.toBeNull();
  });

  it("详情页样式：返回箭头 + 可点击返回按钮 + 当前项", () => {
    let backed = false;
    render(
      <Breadcrumb
        backIcon
        items={[
          { label: "全球商机", onClick: () => { backed = true; } },
          { label: "招标详情" },
        ]}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "面包屑" });
    const back = within(nav).getByRole("button", { name: "全球商机" });
    back.click();
    expect(backed).toBe(true);
    expect(within(nav).queryByRole("link")).not.toBeInTheDocument();
    expect(within(nav).getByText("招标详情").closest('[aria-current="page"]')).not.toBeNull();
    expect(nav.querySelector("svg")).not.toBeNull();
  });

  it("空列表不渲染导航", () => {
    const { container } = render(<Breadcrumb items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
