/**
 * /industry-belt 路由加载态
 * Route-level loading skeleton for industry-belt directory page
 */
export default function BeltLoading() {
  return (
    <div className="space-y-6 animate-pulse">
      {/* 统计条骨架 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-20 rounded-2xl border border-slate-200 bg-white" />
        ))}
      </div>
      {/* 带卡片骨架 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-40 rounded-2xl border border-slate-200 bg-white" />
        ))}
      </div>
    </div>
  );
}
