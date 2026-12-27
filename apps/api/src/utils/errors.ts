import type { ApiError } from "@opshub/contracts";

/** Errors that are safe to show to clients. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ApiError["details"],
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, details?: ApiError["details"]) =>
  new AppError(400, "bad_request", message, details);
export const unauthorized = (message = "Authentication required") => new AppError(401, "unauthorized", message);
export const forbidden = (message = "You do not have permission to perform this action") =>
  new AppError(403, "forbidden", message);
export const notFound = (message = "Not found") => new AppError(404, "not_found", message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const notImplemented = (feature: string) =>
  new AppError(501, "not_implemented", `${feature} is not implemented yet`);

// Node socket/DNS errors, plus PostgreSQL "connection exception" (08xxx), shutdown/startup (57P0x) and too many connections.
const DB_DOWN_CODE = /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|08\w{3}|57P0[1-3]|53300)$/;
const DB_DOWN_MESSAGE = /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;

/** True when the database could not be reached at all (as opposed to rejecting a query). Follows wrapped causes. */
export function isDatabaseUnavailable(err: unknown): boolean {
  for (let cur = err, depth = 0; cur instanceof Error && depth < 5; cur = cur.cause, depth++) {
    const code = (cur as { code?: unknown }).code;
    if ((typeof code === "string" && DB_DOWN_CODE.test(code)) || DB_DOWN_MESSAGE.test(cur.message)) return true;
  }
  return false;
}

export function toApiError(err: unknown, requestId: string | undefined): { status: number; body: ApiError } {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: { code: err.code, message: err.message, ...(requestId ? { requestId } : {}), ...(err.details ? { details: err.details } : {}) },
    };
  }
  // body-parser failures (oversized or malformed bodies) carry a type and an HTTP status.
  const parserType = typeof err === "object" && err !== null ? (err as { type?: unknown }).type : undefined;
  if (parserType === "entity.too.large") {
    return { status: 413, body: { code: "payload_too_large", message: "Upload is larger than the 5 MB limit", ...(requestId ? { requestId } : {}) } };
  }
  if (parserType === "entity.parse.failed") {
    return { status: 400, body: { code: "bad_request", message: "Malformed request body", ...(requestId ? { requestId } : {}) } };
  }
  if (isDatabaseUnavailable(err)) {
    return { status: 503, body: { code: "database_unavailable", message: "The service is temporarily unavailable because its database cannot be reached. Please try again later.", ...(requestId ? { requestId } : {}) } };
  }
  return {
    status: 500,
    body: { code: "internal_error", message: "An unexpected error occurred", ...(requestId ? { requestId } : {}) },
  };
}
