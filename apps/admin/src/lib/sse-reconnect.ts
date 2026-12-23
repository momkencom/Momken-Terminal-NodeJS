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
}

export interface ReconnectingSseClient {
  connect: () => void;
  reconnectNow: () => void;
  pause: () => void;
  resume: () => void;
  close: () => void;
  getState: () => SseConnectionState;
}

export function computeBackoffDelayMs(attempt: number, options: BackoffOptions = {}): number {
  const safeAttempt = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  const baseDelayMs = Math.max(100, options.baseDelayMs ?? 1_000);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 30_000);
  const factor = Math.max(1.1, options.factor ?? 2);
  const jitterRatio = Math.min(0.5, Math.max(0, options.jitterRatio ?? 0.25));
  const randomFn = options.randomFn ?? Math.random;

  const exponential = Math.min(maxDelayMs, baseDelayMs * factor ** safeAttempt);
  if (jitterRatio === 0) return Math.round(exponential);
  const rand = Number.isFinite(randomFn()) ? Math.min(1, Math.max(0, randomFn())) : 0.5;
  const spread = exponential * jitterRatio;
  return Math.round(Math.min(maxDelayMs, Math.max(baseDelayMs, exponential + (rand * 2 - 1) * spread)));
}

export function createReconnectingSseClient(
  options: ReconnectingSseOptions,
): ReconnectingSseClient {
  const withCredentials = options.withCredentials ?? true;
  const maxRetries = options.maxRetries ?? null;
  const createSource =
    options.createEventSource ??
    ((url, init) => new EventSource(url, init) as unknown as EventSourceLike);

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
      clearTimeout(retryTimer);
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
        // ignore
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
        lastErrorAt: Date.now(),
      });
      options.onError?.(retryCount, null);
      return;
    }
    const delayMs = computeBackoffDelayMs(retryCount, options);
    const nextAttempt = retryCount + 1;
    const now = Date.now();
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
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!disposed && !paused) openConnection();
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
    const listeners: Array<[string, EventListener]> = [];
    const bind = (type: string, listener: EventListener) => {
      source.addEventListener(type, listener);
      listeners.push([type, listener]);
    };

    bind("open", () => {
      if (disposed || activeSource !== source) return;
      markConnected();
      options.onOpen?.();
    });

    bind("error", () => {
      if (disposed || activeSource !== source) return;
      teardownActiveSource();
      scheduleReconnect();
    });

    for (const [eventName, handler] of Object.entries(options.events)) {
      bind(eventName, (evt) => {
        if (disposed || activeSource !== source) return;
        markConnected();
        handler(evt as MessageEvent<string>);
      });
    }

    detachListeners = () => {
      for (const [type, listener] of listeners) {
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
