import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { logger } from "../config/logger";
import { incrementCounter, observeHistogram } from "../config/metrics";

declare module "express-serve-static-core" {
  interface Request {
    requestId: string;
    startedAt: number;
  }
}

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header("x-request-id");
  req.requestId = incoming && incoming.length <= 100 ? incoming : randomUUID();
  req.startedAt = process.hrtime.bigint() as unknown as number;
  res.setHeader("x-request-id", req.requestId);
  next();
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - BigInt(req.startedAt as unknown as number)) / 1_000_000;
    const route = `${req.method} ${req.route?.path ? String(req.baseUrl) + String(req.route.path) : req.path}`;
    incrementCounter("http_requests_total", "Total HTTP requests", {
      method: req.method,
      status: String(res.statusCode),
    });
    observeHistogram("http_request_duration_seconds", "HTTP request duration in seconds", durationMs / 1000, {
      method: req.method,
      route,
    });
    const log = durationMs > 1000 ? logger.warn.bind(logger) : logger.info.bind(logger);
    log(
      {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Math.round(durationMs),
        userId: req.auth?.userId,
      },
      "request completed",
    );
  });
  next();
}
