/**
 * 区块标题条（国内信息站风格：左侧色条 + 灰底）
 *
 * @module features/procurement/components/NoticeDetail/SectionHeader
 */
export function SectionHeader({ title, note }: { title: string; note?: string }) {  return (
    <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
      <span className="h-3.5 w-1 rounded-sm bg-teal-600" />
      <h2 className="text-sm font-extrabold text-slate-800">{title}</h2>
      {note ? <span className="ml-auto text-[11px] font-normal text-slate-400">{note}</span> : null}
    </div>
  );
}
