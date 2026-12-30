export class ApiRequestError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(input: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && typeof init.body === "string" && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let res: Response;
  try {
    res = await fetch(input, { credentials: "same-origin", cache: "no-store", ...init, headers });
  } catch {
    throw new ApiRequestError(0, "NETWORK_ERROR", "网络异常，请稍后再试");
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // ignore non-json responses
  }

  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiRequestError(res.status, err?.code || "REQUEST_FAILED", err?.message || "请求失败");
  }

  return data as T;
}
