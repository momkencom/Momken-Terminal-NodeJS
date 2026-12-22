import { EventEmitter } from "node:events";
import { Injectable } from "@nestjs/common";

export interface JobLiveEventPayload {
  source: "agent_command" | "remote_job" | "schedule";
  jobId: string;
  hostId?: string;
  status: string;
  updatedAt: string;
}

export interface AlertLiveEventPayload {
  hostId: string;
  alertId?: number;
  alertKey?: string;
  status: "active" | "acknowledged" | "resolved";
  severity?: string;
  metric?: string;
  updatedAt: string;
}

export interface AuditLiveEventPayload {
  source: "audit" | "webhook";
  category: string;
  action: string;
  status: "ok" | "warning" | "error";
  actor: string;
  resourceType: string;
  resourceId?: string | null;
  createdAt: string;
}

export type UserLiveEvent =
  | { type: "job.updated"; data: JobLiveEventPayload }
  | { type: "alert.updated"; data: AlertLiveEventPayload }
  | { type: "audit.logged"; data: AuditLiveEventPayload };

const globalForEvents = globalThis as typeof globalThis & {
  __momkenLiveEventBus?: EventEmitter;
};

function getLiveEventBus(): EventEmitter {
  if (!globalForEvents.__momkenLiveEventBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(200);
    globalForEvents.__momkenLiveEventBus = emitter;
  }
  return globalForEvents.__momkenLiveEventBus;
}

export function emitAdminOperationalEvent(): void {
  getLiveEventBus().emit("admin:operational");
}

export function emitJobUpdatedEvent(userId: string, data: JobLiveEventPayload): void {
  if (!userId) return;
  getLiveEventBus().emit(`user:${userId}`, {
    type: "job.updated",
    data,
  } satisfies UserLiveEvent);
  emitAdminOperationalEvent();
}

export function emitAlertUpdatedEvent(userId: string, data: AlertLiveEventPayload): void {
  if (!userId) return;
  getLiveEventBus().emit(`user:${userId}`, {
    type: "alert.updated",
    data,
  } satisfies UserLiveEvent);
  emitAdminOperationalEvent();
}

export function emitAuditLoggedEvent(userId: string, data: AuditLiveEventPayload): void {
  if (!userId) return;
  getLiveEventBus().emit(`user:${userId}`, {
    type: "audit.logged",
    data,
  } satisfies UserLiveEvent);
}

@Injectable()
export class LiveEventsService {
  emitJobUpdate(userId: string, data: JobLiveEventPayload): void {
    emitJobUpdatedEvent(userId, data);
  }

  emitAlertUpdate(userId: string, data: AlertLiveEventPayload): void {
    emitAlertUpdatedEvent(userId, data);
  }

  emitAuditEvent(userId: string, data: AuditLiveEventPayload): void {
    emitAuditLoggedEvent(userId, data);
  }

  emitOperationalUpdate(): void {
    emitAdminOperationalEvent();
  }

  subscribeUser(userId: string, listener: (event: UserLiveEvent) => void): () => void {
    const channel = `user:${userId}`;
    const bus = getLiveEventBus();
    bus.on(channel, listener);
    return () => {
      bus.off(channel, listener);
    };
  }

  subscribeAdminOperational(listener: () => void): () => void {
    const bus = getLiveEventBus();
    bus.on("admin:operational", listener);
    return () => {
      bus.off("admin:operational", listener);
    };
  }
}
