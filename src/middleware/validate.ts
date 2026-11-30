import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodTypeAny } from "zod";
import { AppError } from "../common/errors";

type Source = "body" | "query" | "params";

/**
 * Validates and replaces request[source] with the parsed value.
 * Query parsing is stored on res.locals because Express 4 exposes req.query as a getter.
 */
export function validate(schemas: Partial<Record<Source, ZodTypeAny>>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.params) req.params = schemas.params.parse(req.params) as typeof req.params;
      if (schemas.query) {
        const parsed = schemas.query.parse(req.query);
        req.validatedQuery = parsed;
      }
      if (schemas.body) req.body = schemas.body.parse(req.body);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        return next(
          AppError.validation(
            "Please check the highlighted fields",
            error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
          ),
        );
      }
      next(error);
    }
  };
}

declare module "express-serve-static-core" {
  interface Request {
    validatedQuery?: unknown;
  }
}

export function getQuery<T>(req: Request): T {
  return (req.validatedQuery ?? req.query) as T;
}
