import { Controller, Get, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  CurrentUser,
  SessionAuthGuard,
  type AuthenticatedUser,
} from "../common/auth.guard";
import { LiveEventsService, type UserLiveEvent } from "./live-events.service";

const HEARTBEAT_INTERVAL_MS = 20_000;

@Controller("api/v1/events")
@UseGuards(SessionAuthGuard)
export class EventsController {
  constructor(private readonly liveEvents: LiveEventsService) {}

  @Get("stream")
  stream(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ): void {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.status(200);
    res.flushHeaders?.();

    let closed = false;
    const safeWrite = (chunk: string) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(chunk);
      } catch {
        cleanup();
      }
    };

    const writeEvent = (eventName: string, payload: unknown) => {
      safeWrite(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const unsubscribe = this.liveEvents.subscribeUser(
      user.id,
      (event: UserLiveEvent) => {
        writeEvent(event.type, event.data);
      },
    );

    const heartbeat = setInterval(() => {
      safeWrite(": ping\n\n");
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    };

    req.on("close", cleanup);
    res.on("close", cleanup);

    writeEvent("connected", { ok: true });
  }
}
