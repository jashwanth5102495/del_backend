import { Router } from "express";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, optionalAuthenticate } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { authLimiter, otpLimiter } from "../../middleware/rate-limit";
import { authController } from "./auth.controller";
import * as schema from "./auth.validation";

export const authRouter = Router();

authRouter.post("/login", authLimiter, validate({ body: schema.loginBody }), asyncHandler(authController.login));
authRouter.post("/register", authLimiter, validate({ body: schema.registerBody }), asyncHandler(authController.register));
authRouter.post("/otp/request", otpLimiter, validate({ body: schema.requestOtpBody }), asyncHandler(authController.requestOtp));
authRouter.post("/otp/verify", authLimiter, validate({ body: schema.verifyOtpBody }), asyncHandler(authController.verifyOtp));
authRouter.post("/refresh", validate({ body: schema.refreshBody }), asyncHandler(authController.refresh));
authRouter.post("/logout", optionalAuthenticate, validate({ body: schema.logoutBody }), asyncHandler(authController.logout));
authRouter.post("/forgot-password", authLimiter, validate({ body: schema.forgotBody }), asyncHandler(authController.forgotPassword));
authRouter.post("/reset-password", authLimiter, validate({ body: schema.resetBody }), asyncHandler(authController.resetPassword));
authRouter.post(
  "/change-password",
  authenticate,
  validate({ body: schema.changePasswordBody }),
  asyncHandler(authController.changePassword),
);
authRouter.get("/me", authenticate, asyncHandler(authController.me));
