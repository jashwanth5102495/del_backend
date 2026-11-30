import type { Server } from "socket.io";
import { SOCKET_EVENTS, SOCKET_ROOMS } from "@flp/shared-constants";
import { logger } from "../config/logger";

let io: Server | null = null;

export function setSocketServer(server: Server): void {
  io = server;
}

export function getSocketServer(): Server | null {
  return io;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  io?.to(SOCKET_ROOMS.user(userId)).emit(event, payload);
}

export function emitToBooking(bookingId: string, event: string, payload: unknown): void {
  io?.to(SOCKET_ROOMS.booking(bookingId)).emit(event, payload);
}

export function emitToOrder(orderId: string, event: string, payload: unknown): void {
  io?.to(SOCKET_ROOMS.order(orderId)).emit(event, payload);
}

export function emitToPartner(partnerId: string, event: string, payload: unknown): void {
  io?.to(SOCKET_ROOMS.partner(partnerId)).emit(event, payload);
}

export function emitToDispatch(event: string, payload: unknown): void {
  io?.to(SOCKET_ROOMS.dispatch()).emit(event, payload);
}

export function emitToAdminTracking(event: string, payload: unknown): void {
  io?.to(SOCKET_ROOMS.adminTracking()).emit(event, payload);
}

/** Fan-out helper used for booking lifecycle events. */
export function broadcastBookingEvent(
  booking: { id: string; customerId: string; assignedPartnerId?: string | null },
  event: string,
  payload: unknown,
): void {
  emitToBooking(booking.id, event, payload);
  emitToUser(booking.customerId, event, payload);
  emitToDispatch(event, payload);
  emitToAdminTracking(event, payload);
  if (booking.assignedPartnerId) emitToPartner(booking.assignedPartnerId, event, payload);
  logger.debug({ bookingId: booking.id, event }, "booking event broadcast");
}

export const EVENTS = SOCKET_EVENTS;
