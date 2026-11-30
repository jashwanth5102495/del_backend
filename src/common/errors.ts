export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNPROCESSABLE"
  | "TOO_MANY_REQUESTS"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "INTEGRATION_NOT_CONFIGURED";

/**
 * Domain error carrying an HTTP status and a stable machine-readable code.
 * Services throw these; the global error handler serialises them.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }

  static badRequest(message = "Invalid request", details?: unknown) {
    return new AppError(400, "BAD_REQUEST", message, details);
  }
  static validation(message = "Validation failed", details?: unknown) {
    return new AppError(422, "VALIDATION_ERROR", message, details);
  }
  static unauthorized(message = "Authentication required") {
    return new AppError(401, "UNAUTHORIZED", message);
  }
  static forbidden(message = "You do not have permission to perform this action") {
    return new AppError(403, "FORBIDDEN", message);
  }
  static notFound(resource = "Resource") {
    return new AppError(404, "NOT_FOUND", `${resource} not found`);
  }
  static conflict(message = "Resource already exists", details?: unknown) {
    return new AppError(409, "CONFLICT", message, details);
  }
  static unprocessable(message: string, details?: unknown) {
    return new AppError(422, "UNPROCESSABLE", message, details);
  }
  static tooManyRequests(message = "Too many requests") {
    return new AppError(429, "TOO_MANY_REQUESTS", message);
  }
  static integrationNotConfigured(service: string) {
    return new AppError(
      503,
      "INTEGRATION_NOT_CONFIGURED",
      `${service} is not configured on this environment. Add the required credentials to enable it.`,
    );
  }
  static internal(message = "Something went wrong") {
    return new AppError(500, "INTERNAL_ERROR", message);
  }
}
