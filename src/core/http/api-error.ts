/**
 * API 错误类型与 envelope 解析
 *
 * @module core/http/api-error
 * @description 从 api-client 拆出：ApiError、认证端点豁免清单、服务端 envelope → ApiError。
 */
/**
 * API 错误类
 * API Error Class
 * code/detail：后端统一 envelope 的业务错误码与附加字段（如 required_rank/feature），
 * 供上层区分“档位不足 vs 未解锁”等同类 HTTP 403 的不同语义（V2 权益门控）。
 */
export class ApiError extends Error {
  /** 稳定字符串错误标识（ADR-0021 error.type；snake_case 主键） */
  public type?: string;
  /** 错误语义分类（error.kind，11 枚举） */
  public kind?: string;
  constructor(
    public status: number,
    message: string,
    public code?: number,
    public detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** 认证端点豁免清单（ADR-0021 §2.1）：这些端点的 401 是「凭据错误」业务语义，
 *  不触发 Token 刷新/全局登出（否则登录失败会被误当成会话过期清空凭据）。 */
export const AUTH_NO_REFRESH_RE = /\/api\/auth\/(?:login|register|reset-password|forgot-password)(?:\?|\/|$)/;

/** 服务端错误 envelope（ADR-0021）→ ApiError：detail 取容器，type/kind 从 error 容器提取 */
export function toApiError(status: number, body: Record<string, unknown> | undefined, fallbackMsg?: string): ApiError {
  const b = body ?? {};
  const errContainer = b.error as { type?: string; kind?: string } | undefined;
  const e = new ApiError(
    status,
    (b.message as string) || fallbackMsg || `Request failed: ${status}`,
    b.code as number | undefined,
    (b.detail as Record<string, unknown>) ?? {},
  );
  if (errContainer?.type) e.type = errContainer.type;
  if (errContainer?.kind) e.kind = errContainer.kind;
  return e;
}
