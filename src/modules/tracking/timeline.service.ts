import { prisma } from "../../config/prisma";
import { TRACKING_STAGE_LABELS, type TrackingStage, type TrackingEventDto } from "@flp/shared-types";
import { emitToBooking, emitToOrder, EVENTS } from "../../sockets/emitter";

export interface AppendEventInput {
  bookingId?: string | null;
  orderId?: string | null;
  shipmentId?: string | null;
  stage: TrackingStage;
  status: string;
  title?: string;
  description?: string | null;
  actorUserId?: string | null;
  actorName?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt?: Date;
}

/**
 * Single write path for the service timeline. Both apps read these rows; neither
 * app generates timeline entries locally.
 */
export async function appendTrackingEvent(input: AppendEventInput): Promise<TrackingEventDto> {
  const event = await prisma.trackingEvent.create({
    data: {
      bookingId: input.bookingId ?? null,
      orderId: input.orderId ?? null,
      shipmentId: input.shipmentId ?? null,
      stage: input.stage,
      status: input.status,
      title: input.title ?? TRACKING_STAGE_LABELS[input.stage],
      description: input.description ?? null,
      actorUserId: input.actorUserId ?? null,
      actorName: input.actorName ?? null,
      metadata: (input.metadata ?? null) as never,
      occurredAt: input.occurredAt ?? new Date(),
    },
  });

  const dto: TrackingEventDto = {
    id: event.id,
    stage: input.stage,
    status: event.status,
    title: event.title,
    description: event.description,
    occurredAt: event.occurredAt.toISOString(),
    actorName: event.actorName,
  };

  if (input.bookingId) emitToBooking(input.bookingId, EVENTS.TIMELINE_UPDATED, dto);
  if (input.orderId) emitToOrder(input.orderId, EVENTS.TIMELINE_UPDATED, dto);
  return dto;
}

export async function getBookingTimeline(bookingId: string): Promise<TrackingEventDto[]> {
  const rows = await prisma.trackingEvent.findMany({
    where: { bookingId },
    orderBy: { occurredAt: "asc" },
  });
  return rows.map(toDto);
}

export async function getOrderTimeline(orderId: string): Promise<TrackingEventDto[]> {
  const rows = await prisma.trackingEvent.findMany({ where: { orderId }, orderBy: { occurredAt: "asc" } });
  return rows.map(toDto);
}

function toDto(row: {
  id: string;
  stage: string;
  status: string;
  title: string;
  description: string | null;
  occurredAt: Date;
  actorName: string | null;
}): TrackingEventDto {
  return {
    id: row.id,
    stage: row.stage as TrackingStage,
    status: row.status,
    title: row.title,
    description: row.description,
    occurredAt: row.occurredAt.toISOString(),
    actorName: row.actorName,
  };
}

/**
 * Upserts a stage so retries are idempotent: the timeline never shows the same
 * stage twice for the same booking.
 */
export async function appendStageOnce(input: AppendEventInput & { stage: TrackingStage }): Promise<void> {
  const scope = input.bookingId ? { bookingId: input.bookingId } : input.orderId ? { orderId: input.orderId } : null;
  if (!scope) return;
  const existing = await prisma.trackingEvent.findFirst({ where: { ...scope, stage: input.stage } });
  if (existing) return;
  await appendTrackingEvent(input);
}
