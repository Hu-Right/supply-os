/**
 * 相似机会 Tab：按品目码判定相似，取共同码最多的活跃公告
 * Similar Opportunities Tab — item-code overlap
 *
 * @module features/procurement/components/NoticeDetail/SimilarTab
 * @description 调 /api/notices/:id/similar 取与当前公告共享品目码的活跃公告（最多 6 条）。
 *
 *              [2026-12-05] 判定依据改为**只有品目码**（原先带「同国家」兜底）。
 *              线上实测品目码覆盖率 9%，带国家兜底时 91% 的公告会退化成
 *              「同国家最新 6 条」，把修路工程推给医疗设备标书。
 *              源公告无品目码时服务端返回空数组，前端展示引导回列表的空态
 *              （不做同国家兜底、不补齐）。
 */
import { useEffect, useState } from "react";
import { ArrowRight, Globe } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale } from "@/core/i18n";
import { Skeleton } from "@/shared/ui";
import { getCountryDisplayName } from "@/shared/data/countryNames";
import { fetchSimilarNotices } from "../../api";
import { formatNoticeDeadline } from "../../utils/noticeDisplay";
import type { NoticeItem } from "../../types";

interface SimilarTabProps {
  notice: NoticeItem;
  /** 点击相似公告时打开其详情 */
  onOpen: (notice: NoticeItem) => void;
}

const SIMILAR_LIMIT = 6;

export function SimilarTab({ notice, onOpen }: SimilarTabProps) {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [items, setItems] = useState<NoticeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [exhausted, setExhausted] = useState(false);

  useEffect(() => {
    if (notice.noticePk == null) {
      setItems([]);
      setExhausted(true);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setExhausted(false);
    setItems([]);

    fetchSimilarNotices(notice.noticePk, SIMILAR_LIMIT, locale)
      .then((res) => {
        if (cancelled) return;
        const hits = res.items || [];
        setItems(hits);
        setExhausted(hits.length === 0);
      })
      .catch(() => {
        if (!cancelled) setExhausted(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [notice.noticePk, locale]);

  const metaLine = (item: NoticeItem) => {
    const country = getCountryDisplayName(item.countryCode || "", locale);
    const deadline = formatNoticeDeadline(
      item.deadlineTs,
      item.deadlineType,
      item.deadlineTimezone,
      locale,
      t,
      item.timezoneSource
    );
    return [country, deadline].filter(Boolean).join(" · ");
  };

  return (
    <section className="space-y-4">
      <h3 className="text-base font-extrabold text-slate-900">
        {t("detail_tabSimilar") || "相似机会"}
      </h3>

      {loading && (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} variant="rounded" className="h-16 bg-slate-100" />
          ))}
        </div>
      )}

      {!loading && exhausted && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center">
          <Globe className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <p className="text-sm text-slate-500 mb-3">
            {t("detail_similarEmpty") || "暂无相似公告"}
          </p>
          <button
            type="button"
            onClick={() => router.push("/procurement")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-700 px-4 py-2 text-sm font-bold transition-colors"
          >
            {t("detail_similarBrowseAll") || "浏览全部商机"}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {!loading && items.length > 0 && (
        <div className="grid sm:grid-cols-2 gap-2">
          {items.map((item) => (
            <button
              key={item.noticePk}
              type="button"
              onClick={() => onOpen(item)}
              className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 hover:border-teal-200 hover:bg-teal-50/50 transition-colors text-left group"
            >
              <p
                dir="auto"
                className="text-sm font-bold text-slate-800 line-clamp-2 group-hover:text-teal-700 transition-colors"
              >
                {locale === "zh" ? item.titleCn || item.title : item.title}
              </p>
              {metaLine(item) && (
                <p className="text-2xs text-slate-400 mt-1 truncate">{metaLine(item)}</p>
              )}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
