import type { NextFunction, Request, Response } from "express";
import { AppError } from "../common/errors";
import { requireAuth } from "./auth";

/** Requires every listed permission (AND semantics). */
export function requirePermission(...required: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const auth = requireAuth(req);
      if (auth.roles.includes("SUPER_ADMIN")) return next();
      const missing = required.filter((permission) => !auth.permissions.includes(permission));
      if (missing.length > 0) throw AppError.forbidden(`Missing permission: ${missing.join(", ")}`);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Requires at least one of the listed permissions (OR semantics). */
export function requireAnyPermission(...candidates: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const auth = requireAuth(req);
      if (auth.roles.includes("SUPER_ADMIN")) return next();
      if (!candidates.some((permission) => auth.permissions.includes(permission))) {
        throw AppError.forbidden("You do not have permission to perform this action");
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...roleKeys: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const auth = requireAuth(req);
      if (!roleKeys.some((role) => auth.roles.includes(role))) throw AppError.forbidden("Insufficient role");
      next();
    } catch (error) {
      next(error);
    }
  };
}
