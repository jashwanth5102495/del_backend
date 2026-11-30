import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Wraps async handlers so rejected promises reach the global error handler. */
export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}
