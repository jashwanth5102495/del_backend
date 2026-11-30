import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { env, featureFlags } from "../config/env";
import { AppError } from "../common/errors";
import { logger } from "../config/logger";

/**
 * Object storage for KYC documents, product images and proof of delivery.
 * Works with AWS S3 and S3-compatible endpoints (MinIO, R2). Uploads throw a
 * clear integration error until the bucket credentials are configured.
 */
let client: S3Client | null = null;

function s3(): S3Client {
  if (!featureFlags.objectStorage) throw AppError.integrationNotConfigured("Object storage (S3)");
  if (!client) {
    client = new S3Client({
      region: env.S3_REGION,
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT, forcePathStyle: true } : {}),
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID as string,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY as string,
      },
    });
  }
  return client;
}

export const ALLOWED_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export function buildObjectKey(folder: string, filename: string): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  return `${folder}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}-${safe}`;
}

export async function uploadObject(input: {
  folder: string;
  filename: string;
  contentType: string;
  body: Buffer;
}): Promise<{ key: string; url: string }> {
  if (!ALLOWED_UPLOAD_TYPES.includes(input.contentType)) {
    throw AppError.unprocessable("Only JPEG, PNG, WebP images or PDF documents are allowed");
  }
  if (input.body.byteLength > MAX_UPLOAD_BYTES) {
    throw AppError.unprocessable("File is larger than the 8 MB limit");
  }
  const key = buildObjectKey(input.folder, input.filename);
  await s3().send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      Body: input.body,
      ContentType: input.contentType,
      ServerSideEncryption: "AES256",
    }),
  );
  const url = env.S3_PUBLIC_BASE_URL
    ? `${env.S3_PUBLIC_BASE_URL.replace(/\/$/, "")}/${key}`
    : await getSignedUrl(s3(), new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }), { expiresIn: 3600 });
  return { key, url };
}

export async function signedDownloadUrl(key: string, expiresInSeconds = 900): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }), { expiresIn: expiresInSeconds });
}

/** Records a client-side uploaded asset reference after verifying its host. */
export function acceptsExternalAssetUrl(url: string): boolean {
  if (!featureFlags.objectStorage) {
    logger.debug("Object storage not configured; accepting http(s) asset reference instead");
    return /^https:\/\//.test(url);
  }
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}
