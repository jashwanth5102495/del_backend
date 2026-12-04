import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../common/async-handler";
import { authenticate, requireAuth } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ok } from "../../common/api-response";
import { restaurantService } from "./restaurant.service";

/** Signed-in restaurant console (`/api/v1/restaurant/*`). */
export const restaurantRouter = Router();
restaurantRouter.use(authenticate);

restaurantRouter.get("/dashboard", asyncHandler(async (req, res) => ok(res, await restaurantService.dashboard(requireAuth(req).userId))));

restaurantRouter.patch(
  "/status",
  validate({ body: z.object({ isOnline: z.boolean() }) }),
  asyncHandler(async (req, res) => ok(res, await restaurantService.setStatus(requireAuth(req).userId, req.body.isOnline))),
);

restaurantRouter.get("/categories", asyncHandler(async (req, res) => ok(res, await restaurantService.categories(requireAuth(req).userId))));
restaurantRouter.post(
  "/categories",
  validate({ body: z.object({ name: z.string().trim().min(2).max(80) }) }),
  asyncHandler(async (req, res) => ok(res, await restaurantService.createCategory(requireAuth(req).userId, req.body.name))),
);

restaurantRouter.get("/items", asyncHandler(async (req, res) => ok(res, await restaurantService.items(requireAuth(req).userId))));
restaurantRouter.post(
  "/items",
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(140),
      description: z.string().max(500).optional(),
      price: z.number().positive(),
      discountedPrice: z.number().positive().optional(),
      categoryId: z.string().uuid().optional(),
      isVeg: z.boolean().optional(),
      prepTime: z.number().int().min(1).max(240).optional(),
      image: z.string().max(500).optional(),
      tags: z.array(z.string().max(40)).max(10).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await restaurantService.createItem(requireAuth(req).userId, req.body))),
);
restaurantRouter.patch(
  "/items/:id",
  validate({
    params: z.object({ id: z.string().uuid() }),
    body: z.object({
      name: z.string().trim().min(2).max(140).optional(),
      description: z.string().max(500).optional(),
      price: z.number().positive().optional(),
      discountedPrice: z.number().positive().nullable().optional(),
      categoryId: z.string().uuid().nullable().optional(),
      isVeg: z.boolean().optional(),
      prepTime: z.number().int().min(1).max(240).optional(),
      isAvailable: z.boolean().optional(),
      isSoldOut: z.boolean().optional(),
      image: z.string().max(500).nullable().optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await restaurantService.updateItem(requireAuth(req).userId, req.params.id!, req.body))),
);

restaurantRouter.get("/orders", asyncHandler(async (req, res) => ok(res, await restaurantService.orders(requireAuth(req).userId))));
restaurantRouter.patch(
  "/orders/:id/status",
  validate({
    params: z.object({ id: z.string().uuid() }),
    body: z.object({
      action: z.enum(["ACCEPT", "START_PREPARING", "MARK_READY", "PICKED_UP", "COMPLETE", "REJECT", "CANCEL"]),
      reason: z.string().max(300).optional(),
    }),
  }),
  asyncHandler(async (req, res) =>
    ok(res, await restaurantService.transition(requireAuth(req).userId, req.params.id!, req.body.action, req.body.reason)),
  ),
);

restaurantRouter.get(
  "/analytics",
  validate({ query: z.object({ period: z.enum(["today", "week", "month"]).default("today") }) }),
  asyncHandler(async (req, res) => ok(res, await restaurantService.analytics(requireAuth(req).userId, String(req.query.period ?? "today")))),
);

/** Public sign-up (`POST /api/v1/restaurants/apply`). */
export const restaurantApplicationRouter = Router();

restaurantApplicationRouter.post(
  "/apply",
  validate({
    body: z.object({
      ownerName: z.string().trim().min(2).max(120),
      email: z.string().email(),
      restaurantName: z.string().trim().min(2).max(200),
      address: z.string().trim().min(5).max(300),
      city: z.string().trim().min(2).max(120),
      phone: z.string().max(20).optional(),
      cuisines: z.array(z.string().max(60)).max(20).optional(),
      openTime: z.string().max(10).optional(),
      closeTime: z.string().max(10).optional(),
      documents: z.array(z.object({ key: z.string().max(30), name: z.string().max(200) })).max(10).optional(),
    }),
  }),
  asyncHandler(async (req, res) => ok(res, await restaurantService.apply(req.body))),
);
