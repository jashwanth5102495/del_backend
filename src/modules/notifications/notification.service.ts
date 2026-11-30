import { prisma } from "../../config/prisma";
import { sendPush } from "../../integrations/fcm";
import { emitToUser, EVENTS } from "../../sockets/emitter";
import { logger } from "../../config/logger";
import type { NotificationDto } from "@flp/shared-types";
import { featureFlags } from "../../config/env";

export interface NotifyInput {
  userId: string;
  title: string;
  body: string;
  type?: string;
  data?: Record<string, unknown>;
  /** Also attempt push delivery to the user's registered devices. */
  push?: boolean;
}

/**
 * Persists an in-app notification, emits it over the user's socket room and
 * optionally pushes it through FCM. Notification failures never break the
 * business transaction that triggered them.
 */
export async function notifyUser(input: NotifyInput): Promise<void> {
  try {
    const notification = await prisma.notification.create({
      data: {
        userId: input.userId,
        title: input.title,
        body: input.body,
        type: input.type ?? "GENERAL",
        data: (input.data ?? null) as never,
        channel: "IN_APP",
      },
    });
    emitToUser(input.userId, EVENTS.NOTIFICATION, toDto(notification));

    if (input.push && featureFlags.pushNotifications) {
      const devices = await prisma.deviceToken.findMany({ where: { userId: input.userId }, take: 10 });
      await Promise.all(
        devices.map(async (device) => {
          const delivered = await sendPush({
            token: device.token,
            title: input.title,
            body: input.body,
            data: Object.fromEntries(Object.entries(input.data ?? {}).map(([k, v]) => [k, String(v)])),
          });
          if (!delivered) logger.debug({ userId: input.userId }, "push not delivered");
        }),
      );
    }
  } catch (error) {
    logger.warn({ err: error, userId: input.userId }, "failed to deliver notification");
  }
}

export async function notifyMany(userIds: string[], input: Omit<NotifyInput, "userId">): Promise<void> {
  await Promise.all(userIds.map((userId) => notifyUser({ ...input, userId })));
}

export function toDto(row: {
  id: string;
  title: string;
  body: string;
  type: string;
  isRead: boolean;
  createdAt: Date;
  data: unknown;
}): NotificationDto {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    type: row.type,
    isRead: row.isRead,
    createdAt: row.createdAt.toISOString(),
    data: (row.data as Record<string, unknown> | null) ?? null,
  };
}

export async function listNotifications(userId: string, page: number, pageSize: number) {
  const [items, total] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.notification.count({ where: { userId } }),
  ]);
  return { items: items.map(toDto), total };
}
