/**
 * 子站内复制自主站 RFQ 向导的请求层。
 *
 * 同一浏览器内使用伙伴门户的 HttpOnly session cookie 鉴权，不引入主站 JWT。
 */
export interface ApiOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  signal?: AbortSignal;
}

function errorMessageOf(payload: unknown, fallback: string): string {
  if (payload && typeof payload === "object") {
    const p = payload as Record<string, unknown>;
    const err = p.error;
    if (typeof err === "string" && err) return err;
    if (err && typeof err === "object") {
      const nested = (err as Record<string, unknown>).message;
      if (typeof nested === "string" && nested) return nested;
    }
    if (typeof p.message === "string" && p.message) return p.message;
  }
  return fallback;
}

export async function api<T>(endpoint: string, options: ApiOptions = {}): Promise<T> {
  const { body, ...init } = options;
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const hasBody = body !== undefined && body !== null;
  const headers = new Headers(init.headers);
  if (hasBody && !isForm && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(endpoint, {
    ...init,
    credentials: "same-origin",
    headers,
    body: hasBody ? (isForm || typeof body === "string" ? body as BodyInit : JSON.stringify(body)) : undefined,
  });

  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!res.ok) {
    throw new Error(errorMessageOf(payload, `请求失败（${res.status}）`));
  }
  return payload as T;
}

/** 兼容主站导入：当前需求向导只做只读 GET，不需要额外缓存层。 */
export const apiCached = <T>(endpoint: string): Promise<T> => api<T>(endpoint);

/** 已上传附件/图片的二进制读取（同样靠伙伴门户会话 cookie 鉴权）。 */
export async function apiBlob(endpoint: string, options: RequestInit = {}): Promise<Blob> {
  const res = await fetch(endpoint, { ...options, credentials: "same-origin" });
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new Error(errorMessageOf(payload, `文件读取失败（${res.status}）`));
  }
  return res.blob();
}

/** 文件下载：以伙伴门户会话 cookie 拉取 Blob 后保存到本地。 */
export async function downloadFile(url: string, fallbackFileName: string): Promise<void> {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`文件下载失败（${res.status}）`);
  const disposition = res.headers.get("Content-Disposition") || "";
  const matched = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const fileName = matched ? decodeURIComponent(matched[1]) : fallbackFileName;
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
