import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { SOCKET_EVENTS, SOCKET_ROOMS } from "@flp/shared-constants";
import { corsOrigins, env } from "../config/env";
import { logger } from "../config/logger";
import { prisma } from "../config/prisma";
import { redis } from "../config/redis";
import { verifyAccessToken } from "../utils/jwt";
import { trackingService } from "../modules/tracking/tracking.service";
import { setSocketServer } from "./emitter";
import { AppError } from "../common/errors";

interface SocketUser {
  userId: string;
  partnerId: string | null;
  permissions: string[];
  roles: string[];
}

async function authorizeBooking(bookingId: string, user: SocketUser): Promise<boolean> {
  if (user.permissions.includes("tracking:read")) return true;
  const booking = await prisma.transportBooking.findUnique({
    where: { id: bookingId },
    select: { customerId: true, assignments: { select: { partnerId: true, status: true } } },
  });
  if (!booking) return false;
  if (booking.customerId === user.userId) return true;
  return !!user.partnerId && booking.assignments.some((a) => a.partnerId === user.partnerId && a.status === "ACCEPTED");
}

async function authorizeOrder(orderId: string, user: SocketUser): Promise<boolean> {
  if (user.permissions.includes("orders:read")) return true;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { customerId: true } });
  return !!order && order.customerId === user.userId;
}

export function initSockets(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: { origin: corsOrigins.length > 0 ? corsOrigins : true, credentials: true },
    pingInterval: 25_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 1e6,
  });

  if (redis) {
    const pubClient = redis.duplicate();
    const subClient = redis.duplicate();
    pubClient.connect().catch((error: Error) => logger.warn({ err: error.message }, "socket redis pub failed"));
    subClient.connect().catch((error: Error) => logger.warn({ err: error.message }, "socket redis sub failed"));
    io.adapter(createAdapter(pubClient, subClient));
    logger.info("Socket.IO Redis adapter enabled");
  }

  io.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ??
        (typeof socket.handshake.query.token === "string" ? socket.handshake.query.token : undefined);
      if (!token) return next(new Error("unauthorized"));
      const claims = verifyAccessToken(token);

      const user = await prisma.user.findUnique({
        where: { id: claims.sub },
        include: {
          roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
          partnerProfile: { select: { id: true, status: true } },
        },
      });
      if (!user || user.status !== "ACTIVE" || user.deletedAt) return next(new Error("unauthorized"));

      socket.data.user = {
        userId: user.id,
        partnerId: user.partnerProfile?.id ?? null,
        permissions: [...new Set(user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.key)))],
        roles: user.roles.map((r) => r.role.key),
      } satisfies SocketUser;
      next();
    } catch (error) {
      logger.debug({ err: (error as Error).message }, "socket auth rejected");
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const user = socket.data.user as SocketUser;
    socket.join(SOCKET_ROOMS.user(user.userId));
    if (user.partnerId) socket.join(SOCKET_ROOMS.partner(user.partnerId));
    if (user.permissions.includes("tracking:read")) {
      socket.join(SOCKET_ROOMS.dispatch());
      socket.join(SOCKET_ROOMS.adminTracking());
    }

    socket.emit("connected", { userId: user.userId, partnerId: user.partnerId });

    socket.on(SOCKET_EVENTS.TRACKING_SUBSCRIBE, async (payload: { bookingId?: string; orderId?: string }, ack?: (response: unknown) => void) => {
      try {
        if (payload?.bookingId) {
          const allowed = await authorizeBooking(payload.bookingId, user);
          if (!allowed) throw AppError.forbidden("Not authorized to track this booking");
          socket.join(SOCKET_ROOMS.booking(payload.bookingId));
          const snapshot = await trackingService.getBookingSnapshot(payload.bookingId);
          ack?.({ success: true, room: SOCKET_ROOMS.booking(payload.bookingId), snapshot });
          return;
        }
        if (payload?.orderId) {
          const allowed = await authorizeOrder(payload.orderId, user);
          if (!allowed) throw AppError.forbidden("Not authorized to track this order");
          socket.join(SOCKET_ROOMS.order(payload.orderId));
          ack?.({ success: true, room: SOCKET_ROOMS.order(payload.orderId), snapshot: await trackingService.getOrderSnapshot(payload.orderId) });
          return;
        }
        ack?.({ success: false, error: "bookingId or orderId is required" });
      } catch (error) {
        ack?.({ success: false, error: (error as Error).message });
      }
    });

    socket.on(SOCKET_EVENTS.TRACKING_UNSUBSCRIBE, (payload: { bookingId?: string; orderId?: string }, ack?: (response: unknown) => void) => {
      if (payload?.bookingId) socket.leave(SOCKET_ROOMS.booking(payload.bookingId));
      if (payload?.orderId) socket.leave(SOCKET_ROOMS.order(payload.orderId));
      ack?.({ success: true });
    });

    socket.on(
      SOCKET_EVENTS.DRIVER_LOCATION_UPDATE,
      async (
        payload: {
          bookingId: string;
          latitude: number;
          longitude: number;
          heading?: number;
          speedKph?: number;
          accuracyMeters?: number;
          recordedAt: string;
          clientEventId?: string;
        },
        ack?: (response: unknown) => void,
      ) => {
        try {
          if (!user.partnerId) throw AppError.forbidden("Only partners can publish location");
          const result = await trackingService.recordLocation({
            partnerId: user.partnerId,
            userId: user.userId,
            bookingId: payload.bookingId,
            latitude: payload.latitude,
            longitude: payload.longitude,
            heading: payload.heading,
            speedKph: payload.speedKph,
            accuracyMeters: payload.accuracyMeters,
            recordedAt: payload.recordedAt,
            clientEventId: payload.clientEventId,
          });
          ack?.({ success: true, ...result });
        } catch (error) {
          ack?.({ success: false, error: (error as Error).message });
        }
      },
    );

    socket.on("error", (error) => logger.warn({ err: error.message, userId: user.userId }, "socket error"));
    socket.on("disconnect", (reason) => logger.debug({ userId: user.userId, reason }, "socket disconnected"));
  });

  setSocketServer(io);
  logger.info({ env: env.NODE_ENV }, "Socket.IO gateway ready");
  return io;
}
