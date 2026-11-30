import type { Response } from "express";
import type { PageMeta } from "@flp/shared-types";

export interface SuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: PageMeta & Record<string, unknown>;
}

export function ok<T>(res: Response, data: T, meta?: PageMeta & Record<string, unknown>): Response {
  const payload: SuccessEnvelope<T> = meta ? { success: true, data, meta } : { success: true, data };
  return res.status(200).json(payload);
}

export function created<T>(res: Response, data: T): Response {
  return res.status(201).json({ success: true, data } satisfies SuccessEnvelope<T>);
}

export function accepted<T>(res: Response, data: T): Response {
  return res.status(202).json({ success: true, data } satisfies SuccessEnvelope<T>);
}

export function paginated<T>(res: Response, items: T[], meta: PageMeta): Response {
  return res.status(200).json({ success: true, data: { items, meta } });
}

export function noContent(res: Response): Response {
  return res.status(204).send();
}
