import { STATUS_LABEL } from "@/partner/lib/format";

export function StatusPill({ status }: { status: string }) {
  return (
    <span className={"pill pill-" + status}>
      <span className="dot" />
      {STATUS_LABEL[status] || status}
    </span>
  );
}
