export function LoadingBlock({ label = "加载中…" }: { label?: string }) {
  return (
    <div className="loading-block">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function FullPageLoading({ label = "加载中…" }: { label?: string }) {
  return (
    <div className="full-loading">
      <LoadingBlock label={label} />
    </div>
  );
}
