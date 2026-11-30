import { z } from "zod";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  requestOtpSchema,
  resetPasswordSchema,
  verifyOtpSchema,
} from "@flp/shared-validation";

export const loginBody = loginSchema;
export const requestOtpBody = requestOtpSchema;
export const verifyOtpBody = verifyOtpSchema;
export const registerBody = registerSchema;
export const refreshBody = refreshTokenSchema;
export const forgotBody = forgotPasswordSchema;
export const resetBody = resetPasswordSchema;
export const changePasswordBody = changePasswordSchema;
export const logoutBody = z.object({ refreshToken: z.string().min(10).optional() }).optional();
