import assert from "node:assert/strict";
import test from "node:test";
import {
  computeBackoffDelayMs,
  createReconnectingSseClient,
  type EventSourceLike,
  type SseConnectionState,
} from "./sse-reconnect.ts";

class FakeEventSource implements EventSourceLike {
  readonly url: string;
  readonly withCredentials: boolean;
  closed = false;
  listeners = new Map<string, Set<EventListener>>();

  constructor(url: string, init: { withCredentials: boolean }) {
    this.url = url;
    this.withCredentials = init.withCredentials;
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, data?: string): void {
    const event =
      data !== undefined
        ? ({ type, data } as unknown as Event)
        : ({ type } as Event);
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

test("computeBackoffDelayMs applies exponential progression, cap, and bounded jitter", () => {
  assert.equal(computeBackoffDelayMs(0, { jitterRatio: 0 }), 1000);
  assert.equal(computeBackoffDelayMs(1, { jitterRatio: 0 }), 2000);
  assert.equal(computeBackoffDelayMs(2, { jitterRatio: 0 }), 4000);
  assert.equal(computeBackoffDelayMs(3, { jitterRatio: 0 }), 8000);
  assert.equal(computeBackoffDelayMs(4, { jitterRatio: 0 }), 16000);
  assert.equal(computeBackoffDelayMs(5, { jitterRatio: 0 }), 30000);
  assert.equal(computeBackoffDelayMs(10, { jitterRatio: 0 }), 30000);
  assert.equal(computeBackoffDelayMs(-3, { jitterRatio: 0 }), 1000);

  // Midpoint random (0.5) adds zero jitter
  assert.equal(computeBackoffDelayMs(2, { jitterRatio: 0.25, randomFn: () => 0.5 }), 4000);
  // Lower bound (0.0) reduces by 25%, clamped at baseDelayMs
  assert.equal(computeBackoffDelayMs(2, { jitterRatio: 0.25, randomFn: () => 0 }), 3000);
  // Upper bound (1.0) increases by 25%, clamped at maxDelayMs
  assert.equal(computeBackoffDelayMs(2, { jitterRatio: 0.25, randomFn: () => 1 }), 5000);
  assert.equal(computeBackoffDelayMs(5, { jitterRatio: 0.25, randomFn: () => 1 }), 30000);
});

test("createReconnectingSseClient retries with exponential backoff and resets attempt on recovery", () => {
  const createdSources: FakeEventSource[] = [];
  const timers: Array<{ id: number; ms: number; cb: () => void; cleared: boolean }> = [];
  const states: SseConnectionState[] = [];
  const receivedStatuses: string[] = [];
  let now = 1_000_000;
  let nextTimerId = 1;

  const client = createReconnectingSseClient({
    url: "/api/v1/admin/system-status/stream",
    baseDelayMs: 1000,
    maxDelayMs: 8000,
    jitterRatio: 0,
    nowFn: () => now,
    setTimeoutFn: (cb, ms) => {
      const entry = { id: nextTimerId++, ms, cb, cleared: false };
      timers.push(entry);
      return entry.id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (id) => {
      const entry = timers.find((t) => t.id === (id as unknown as number));
      if (entry) entry.cleared = true;
    },
    createEventSource: (url, init) => {
      const src = new FakeEventSource(url, init);
      createdSources.push(src);
      return src;
    },
    onStateChange: (s) => states.push(s),
    events: {
      status: (evt) => receivedStatuses.push(evt.data),
    },
  });

  client.connect();
  assert.equal(createdSources.length, 1);
  assert.equal(states.at(-1)?.status, "connecting");

  createdSources[0].emit("open");
  createdSources[0].emit("status", '{"overall_status":"healthy"}');
  assert.equal(states.at(-1)?.status, "connected");
  assert.deepEqual(receivedStatuses, ['{"overall_status":"healthy"}']);

  // First drop -> closes broken EventSource, schedules 1000ms retry
  createdSources[0].emit("error");
  assert.equal(createdSources[0].closed, true);
  assert.equal(createdSources[0].listeners.get("error")?.size ?? 0, 0);
  assert.equal(states.at(-1)?.status, "reconnecting");
  assert.equal(states.at(-1)?.attempt, 1);
  assert.equal(states.at(-1)?.backoffMs, 1000);
  assert.equal(states.at(-1)?.nextRetryAt, now + 1000);
  assert.equal(timers[0]?.ms, 1000);

  // Fire timer -> second EventSource opens, fails again -> 2000ms retry
  now += 1000;
  timers[0].cb();
  assert.equal(createdSources.length, 2);
  createdSources[1].emit("error");
  assert.equal(timers[1]?.ms, 2000);
  assert.equal(states.at(-1)?.attempt, 2);

  // Third retry -> 4000ms
  now += 2000;
  timers[1].cb();
  assert.equal(createdSources.length, 3);
  createdSources[2].emit("error");
  assert.equal(timers[2]?.ms, 4000);
  assert.equal(states.at(-1)?.attempt, 3);

  // Fourth retry succeeds via named event -> resets attempt to 0
  now += 4000;
  timers[2].cb();
  assert.equal(createdSources.length, 4);
  createdSources[3].emit("status", '{"overall_status":"degraded"}');
  assert.equal(states.at(-1)?.status, "connected");
  assert.equal(states.at(-1)?.attempt, 0);
  assert.equal(states.at(-1)?.backoffMs, null);

  // Next drop starts back at 1000ms base delay
  createdSources[3].emit("error");
  assert.equal(timers[3]?.ms, 1000);
  assert.equal(states.at(-1)?.attempt, 1);

  client.close();
  assert.equal(timers[3]?.cleared, true);
  assert.equal(states.at(-1)?.status, "closed");
});

test("createReconnectingSseClient supports pause/resume, reconnectNow, and maxRetries", () => {
  const createdSources: FakeEventSource[] = [];
  const timers: Array<{ id: number; ms: number; cb: () => void; cleared: boolean }> = [];
  const states: SseConnectionState[] = [];
  let nextTimerId = 1;

  const client = createReconnectingSseClient({
    url: "/api/v1/admin/system-status/stream",
    baseDelayMs: 500,
    maxDelayMs: 4000,
    jitterRatio: 0,
    maxRetries: 2,
    setTimeoutFn: (cb, ms) => {
      const entry = { id: nextTimerId++, ms, cb, cleared: false };
      timers.push(entry);
      return entry.id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (id) => {
      const entry = timers.find((t) => t.id === (id as unknown as number));
      if (entry) entry.cleared = true;
    },
    createEventSource: (url, init) => {
      const src = new FakeEventSource(url, init);
      createdSources.push(src);
      return src;
    },
    onStateChange: (s) => states.push(s),
    events: {},
  });

  client.connect();
  createdSources[0].emit("error");
  assert.equal(timers.length, 1);

  // Pause cancels pending retry timer cleanly
  client.pause();
  assert.equal(timers[0].cleared, true);
  assert.equal(states.at(-1)?.status, "paused");

  // Resume resets retry budget and opens a fresh connection immediately
  client.resume();
  assert.equal(createdSources.length, 2);

  // reconnectNow cancels waiting backoff and opens immediately
  createdSources[1].emit("error");
  assert.equal(timers.length, 2);
  client.reconnectNow();
  assert.equal(timers[1].cleared, true);
  assert.equal(createdSources.length, 3);

  // Exceeding maxRetries (2) transitions cleanly to closed
  createdSources[2].emit("error"); // attempt 1
  timers[2].cb();
  createdSources[3].emit("error"); // attempt 2
  timers[3].cb();
  createdSources[4].emit("error"); // exceeded maxRetries -> closed
  assert.equal(states.at(-1)?.status, "closed");
});
