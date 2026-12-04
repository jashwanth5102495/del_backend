import type { Request, Response } from "express";
import { ok, created } from "../../common/api-response";
import { requireAuth } from "../../middleware/auth";
import { authService } from "./auth.service";

function meta(req: Request) {
  return { userAgent: req.header("user-agent"), ip: req.ip };
}

export const authController = {
  async login(req: Request, res: Response) {
    return ok(res, await authService.login(req.body, meta(req)));
  },
  async requestOtp(req: Request, res: Response) {
    return ok(res, await authService.requestOtp(req.body.phone, req.body.purpose ?? "LOGIN", req.body.countryCode));
  },
  async verifyOtp(req: Request, res: Response) {
    return ok(res, await authService.verifyOtp(req.body.phone, req.body.otp, req.body.purpose ?? "LOGIN", meta(req)));
  },
  async register(req: Request, res: Response) {
    return created(res, await authService.register(req.body, meta(req)));
  },
  async refresh(req: Request, res: Response) {
    return ok(res, await authService.refresh(req.body.refreshToken, meta(req)));
  },
  async logout(req: Request, res: Response) {
    return ok(res, await authService.logout(req.body?.refreshToken, req.auth?.userId));
  },
  async forgotPassword(req: Request, res: Response) {
    return ok(res, await authService.forgotPassword(req.body.email));
  },
  async resetPassword(req: Request, res: Response) {
    return ok(res, await authService.resetPassword(req.body.token, req.body.password));
  },
  async changePassword(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await authService.changePassword(auth.userId, req.body.currentPassword, req.body.newPassword));
  },
  async me(req: Request, res: Response) {
    const auth = requireAuth(req);
    return ok(res, await authService.me(auth.userId));
  },
};
