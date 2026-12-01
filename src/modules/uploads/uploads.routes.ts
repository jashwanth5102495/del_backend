import { Router } from "express";
import multer from "multer";
import { asyncHandler } from "../../common/async-handler";
import { authenticate } from "../../middleware/auth";
import { requireAuth } from "../../middleware/auth";
import { created, ok } from "../../common/api-response";
import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES, uploadObject, acceptsExternalAssetUrl } from "../../integrations/storage";
import { AppError } from "../../common/errors";
import { featureFlags } from "../../config/env";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES } });

const FOLDERS = ["partners", "businesses", "products", "proof-of-delivery", "support"] as const;

export const uploadsRouter = Router();

/**
 * Public upload endpoint for partner applications — called before the partner
 * has an account. Only allows the "partners" folder and limits file size.
 */
uploadsRouter.post(
  "/public",
  upload.single("file"),
  asyncHandler(async (req, res) => {
    if (!featureFlags.objectStorage) {
      // S3 not configured — return a stub so the form submission continues
      return ok(res, { key: "pending", url: null, allowedTypes: ALLOWED_UPLOAD_TYPES });
    }
    if (!req.file) throw AppError.badRequest("No file supplied");
    const result = await uploadObject({
      folder: "partners",
      filename: req.file.originalname,
      contentType: req.file.mimetype,
      body: req.file.buffer,
    });
    return created(res, { ...result, allowedTypes: ALLOWED_UPLOAD_TYPES });
  }),
);

uploadsRouter.use(authenticate);

/**
 * Multipart upload to S3. When object storage is not configured the endpoint
 * refuses rather than pretending the file was stored.
 */
uploadsRouter.post(
  "/",
  upload.single("file"),
  asyncHandler(async (req, res) => {
    requireAuth(req);
    if (!featureFlags.objectStorage) {
      throw AppError.integrationNotConfigured("Object storage (S3)");
    }
    if (!req.file) throw AppError.badRequest("No file supplied");
    const folder = (typeof req.body.folder === "string" ? req.body.folder : "support") as (typeof FOLDERS)[number];
    if (!FOLDERS.includes(folder)) throw AppError.badRequest("Unknown upload folder");
    const result = await uploadObject({
      folder,
      filename: req.file.originalname,
      contentType: req.file.mimetype,
      body: req.file.buffer,
    });
    return created(res, { ...result, allowedTypes: ALLOWED_UPLOAD_TYPES });
  }),
);

/**
 * Clients that upload directly to S3 can register the resulting https URL.
 * The URL host is validated before it is accepted into a document record.
 */
uploadsRouter.post(
  "/url",
  asyncHandler(async (req, res) => {
    requireAuth(req);
    const url = String(req.body?.url ?? "");
    if (!acceptsExternalAssetUrl(url)) throw AppError.badRequest("A valid https asset URL is required");
    return ok(res, { url });
  }),
);
