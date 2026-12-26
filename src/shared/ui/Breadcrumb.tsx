/**
 * 通用面包屑导航。
 *
 * 用于服务端渲染的公开内容页；不依赖 hooks，可同时在 Server / Client Component 中使用。
 * aria-current="page" 只标在最后一项；导航顺序与页面层级保持一致。
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export interface BreadcrumbItem {
  label: ReactNode;
  href?: string;
  /** 截断时鼠标悬浮展示的完整文本；省略时取字符串 label。 */
  title?: string;
  /** 客户端返回动作；有值时渲染成 button（如详情页"返回列表"）。 */
  onClick?: () => void;
}

export interface BreadcrumbProps {
  items: readonly BreadcrumbItem[];
  /** 默认中文；英文页可传 "Breadcrumb"。 */
  ariaLabel?: string;
  className?: string;
  /** 第一项前显示返回箭头（详情页样式：← 全球商机 / 招标详情）。 */
  backIcon?: boolean;
}

export function Breadcrumb({
  items,
  ariaLabel = "面包屑",
  className,
  backIcon = false,
}: BreadcrumbProps) {
  if (items.length === 0) return null;

  return (
    <nav
      aria-label={ariaLabel}
      className={[
        "flex min-w-0 flex-wrap items-center text-xs text-slate-500",
        className || "",
      ].join(" ")}
    >
      <ol className="flex min-w-0 flex-wrap items-center gap-y-1">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          const title =
            item.title ?? (typeof item.label === "string" ? item.label : undefined);
          const content = (
            <>
              {index === 0 && backIcon && (
                <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">{item.label}</span>
            </>
          );

          return (
            <li key={`${item.href ?? "crumb"}-${index}`} className="flex min-w-0 items-center">
              {index > 0 && (
                <span aria-hidden="true" className="mx-2 text-slate-300">
                  /
                </span>
              )}
              {isLast ? (
                <span
                  title={title}
                  aria-current="page"
                  className="inline-flex min-w-0 max-w-[18rem] items-center gap-1 rounded-sm font-medium text-slate-700 sm:max-w-[26rem]"
                >
                  {content}
                </span>
              ) : item.onClick ? (
                <button
                  type="button"
                  onClick={item.onClick}
                  title={title}
                  className="inline-flex min-w-0 max-w-[18rem] cursor-pointer items-center gap-1 rounded-sm transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/30 sm:max-w-[26rem]"
                >
                  {content}
                </button>
              ) : item.href ? (
                <Link
                  href={item.href}
                  title={title}
                  className="inline-flex min-w-0 max-w-[18rem] items-center gap-1 rounded-sm transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/30 sm:max-w-[26rem]"
                >
                  {content}
                </Link>
              ) : (
                <span
                  title={title}
                  className="inline-flex min-w-0 max-w-[18rem] items-center gap-1 rounded-sm sm:max-w-[26rem]"
                >
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
