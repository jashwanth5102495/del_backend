import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { AppError } from "../common/errors";
import { logger } from "../config/logger";
import { isProduction } from "../config/env";

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, "NOT_FOUND", `Route ${req.method} ${req.originalUrl} does not exist`));
}

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Something went wrong";
  let details: unknown;

  if (error instanceof AppError) {
    status = error.statusCode;
    code = error.code;
    message = error.message;
    details = error.details;
  } else if (error instanceof ZodError) {
    status = 422;
    code = "VALIDATION_ERROR";
    message = "Please check the highlighted fields";
    details = error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }));
  } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      status = 409;
      code = "CONFLICT";
      const target = Array.isArray(error.meta?.target) ? (error.meta?.target as string[]).join(", ") : "value";
      message = `A record with this ${target} already exists`;
    } else if (error.code === "P2025") {
      status = 404;
      code = "NOT_FOUND";
      message = "The requested record was not found";
    } else if (error.code === "P2003") {
      status = 409;
      code = "CONFLICT";
      message = "This record is referenced by other data and cannot be changed";
    } else {
      status = 400;
      code = "BAD_REQUEST";
      message = "The database rejected this request";
      if (!isProduction) details = error.message;
    }
  } else if (error instanceof Prisma.PrismaClientValidationError) {
    status = 400;
    code = "BAD_REQUEST";
    message = "Invalid data supplied";
  } else if (error instanceof Error) {
    message = isProduction ? "Something went wrong" : error.message;
  }

  if (status >= 500) {
    logger.error({ err: error, requestId: req.requestId, userId: req.auth?.userId }, "unhandled error");
  } else if (status !== 404) {
    logger.warn({ code, message, requestId: req.requestId, path: req.originalUrl }, "request rejected");
  }

  res.status(status).json({
    success: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
    requestId: req.requestId,
  });
}
