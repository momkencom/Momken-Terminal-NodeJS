export type SseConnectionPhase =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "paused"
  | "closed";

export interface SseConnectionState {
  status: SseConnectionPhase;
  attempt: number;
  backoffMs: number | null;
  nextRetryAt: number | null;
  lastErrorAt: number | null;
}

export interface BackoffOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  factor?: number;
  jitterRatio?: number;
  randomFn?: () => number;
}

export interface EventSourceLike {
  addEventListener: (type: string, listener: EventListener) => void;
  removeEventListener: (type: string, listener: EventListener) => void;
  close: () => void;
}

export interface ReconnectingSseOptions extends BackoffOptions {
  url: string;
  withCredentials?: boolean;
  maxRetries?: number | null;
  events: Record<string, (event: MessageEvent<string>) => void>;
  onOpen?: () => void;
  onError?: (attempt: number, delayMs: number | null) => void;
  onStateChange?: (state: SseConnectionState) => void;
  createEventSource?: (url: string, init: { withCredentials: boolean }) => EventSourceLike;
  setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  nowFn?: () => number;
}

export interface ReconnectingSseClient {
  connect: () => void;
  reconnectNow: () => void;
  pause: () => void;
  resume: () => void;
  close: () => void;
  getState: () => SseConnectionState;
}

export const DEFAULT_SSE_BASE_DELAY_MS = 1_000;
export const DEFAULT_SSE_MAX_DELAY_MS = 30_000;
export const DEFAULT_SSE_BACKOFF_FACTOR = 2;
export const DEFAULT_SSE_JITTER_RATIO = 0.25;

export function computeBackoffDelayMs(attempt: number, options: BackoffOptions = {}): number {
  const safeAttempt = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  const baseDelayMs = Math.max(100, options.baseDelayMs ?? DEFAULT_SSE_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_SSE_MAX_DELAY_MS);
  const factor = Math.max(1.1, options.factor ?? DEFAULT_SSE_BACKOFF_FACTOR);
  const jitterRatio = Math.min(0.5, Math.max(0, options.jitterRatio ?? DEFAULT_SSE_JITTER_RATIO));
  const randomFn = options.randomFn ?? Math.random;

  const exponential = Math.min(maxDelayMs, baseDelayMs * factor ** safeAttempt);
  if (jitterRatio === 0) {
    return Math.round(exponential);
  }

  const rawRand = randomFn();
  const clampedRand = Number.isFinite(rawRand) ? Math.min(1, Math.max(0, rawRand)) : 0.5;
  const spread = exponential * jitterRatio;
  const jittered = exponential + (clampedRand * 2 - 1) * spread;
  return Math.round(Math.min(maxDelayMs, Math.max(baseDelayMs, jittered)));
}

export function createReconnectingSseClient(
  options: ReconnectingSseOptions,
): ReconnectingSseClient {
  const setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimeoutFn = options.clearTimeoutFn ?? ((id) => clearTimeout(id));
  const nowFn = options.nowFn ?? (() => Date.now());
  const withCredentials = options.withCredentials ?? true;
  const maxRetries = options.maxRetries ?? null;

  const createSource =
    options.createEventSource ??
    ((url, init) => {
      if (typeof EventSource === "undefined") {
        throw new Error("EventSource is not available in this environment");
      }
      return new EventSource(url, init) as unknown as EventSourceLike;
    });

  let disposed = false;
  let paused = false;
  let activeSource: EventSourceLike | null = null;
  let detachListeners: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;

  let state: SseConnectionState = {
    status: "connecting",
    attempt: 0,
    backoffMs: null,
    nextRetryAt: null,
    lastErrorAt: null,
  };

  const emitState = (next: SseConnectionState) => {
    state = next;
    options.onStateChange?.(next);
  };

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeoutFn(retryTimer);
      retryTimer = null;
    }
  };

  const teardownActiveSource = () => {
    if (detachListeners) {
      detachListeners();
      detachListeners = null;
    }
    if (activeSource) {
      try {
        activeSource.close();
      } catch {
        // Ignore close errors during teardown
      }
      activeSource = null;
    }
  };

  const markConnected = () => {
    retryCount = 0;
    clearRetryTimer();
    if (state.status !== "connected" || state.attempt !== 0 || state.backoffMs !== null) {
      emitState({
        status: "connected",
        attempt: 0,
        backoffMs: null,
        nextRetryAt: null,
        lastErrorAt: state.lastErrorAt,
      });
    }
  };

  const scheduleReconnect = () => {
    if (disposed || paused) return;
    if (maxRetries !== null && retryCount >= maxRetries) {
      emitState({
        status: "closed",
        attempt: retryCount,
        backoffMs: null,
        nextRetryAt: null,
        lastErrorAt: nowFn(),
      });
      options.onError?.(retryCount, null);
      return;
    }

    const delayMs = computeBackoffDelayMs(retryCount, options);
    const nextAttempt = retryCount + 1;
    const now = nowFn();
    retryCount = nextAttempt;

    emitState({
      status: "reconnecting",
      attempt: nextAttempt,
      backoffMs: delayMs,
      nextRetryAt: now + delayMs,
      lastErrorAt: now,
    });
    options.onError?.(nextAttempt, delayMs);

    clearRetryTimer();
    retryTimer = setTimeoutFn(() => {
      retryTimer = null;
      if (!disposed && !paused) {
        openConnection();
      }
    }, delayMs);
  };

  const openConnection = () => {
    if (disposed || paused) return;
    clearRetryTimer();
    teardownActiveSource();

    emitState({
      status: retryCount > 0 ? "reconnecting" : "connecting",
      attempt: retryCount,
      backoffMs: state.backoffMs,
      nextRetryAt: null,
      lastErrorAt: state.lastErrorAt,
    });

    let source: EventSourceLike;
    try {
      source = createSource(options.url, { withCredentials });
    } catch {
      scheduleReconnect();
      return;
    }

    activeSource = source;
    const boundListeners: Array<[string, EventListener]> = [];

    const bind = (type: string, listener: EventListener) => {
      source.addEventListener(type, listener);
      boundListeners.push([type, listener]);
    };

    const handleOpen: EventListener = () => {
      if (disposed || activeSource !== source) return;
      markConnected();
      options.onOpen?.();
    };

    const handleError: EventListener = () => {
      if (disposed || activeSource !== source) return;
      // Close the browser EventSource so its fixed internal timer does not bypass exponential backoff.
      teardownActiveSource();
      scheduleReconnect();
    };

    bind("open", handleOpen);
    bind("error", handleError);

    for (const [eventName, handler] of Object.entries(options.events)) {
      const wrapped: EventListener = (evt) => {
        if (disposed || activeSource !== source) return;
        markConnected();
        handler(evt as MessageEvent<string>);
      };
      bind(eventName, wrapped);
    }

    detachListeners = () => {
      for (const [type, listener] of boundListeners) {
        source.removeEventListener(type, listener);
      }
    };
  };

  return {
    connect() {
      if (disposed) return;
      paused = false;
      openConnection();
    },
    reconnectNow() {
      if (disposed) return;
      paused = false;
      retryCount = 0;
      clearRetryTimer();
      openConnection();
    },
    pause() {
      if (disposed || paused) return;
      paused = true;
      clearRetryTimer();
      teardownActiveSource();
      emitState({
        status: "paused",
        attempt: retryCount,
        backoffMs: null,
        nextRetryAt: null,
        lastErrorAt: state.lastErrorAt,
      });
    },
    resume() {
      if (disposed || !paused) return;
      paused = false;
      retryCount = 0;
      openConnection();
    },
    close() {
      if (disposed) return;
      disposed = true;
      clearRetryTimer();
      teardownActiveSource();
      emitState({
        status: "closed",
        attempt: retryCount,
        backoffMs: null,
        nextRetryAt: null,
        lastErrorAt: state.lastErrorAt,
      });
    },
    getState() {
      return state;
    },
  };
}
