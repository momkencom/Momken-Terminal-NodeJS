import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type net from "node:net";
import path from "node:path";
import { NextResponse } from "next/server";

type ExpressHandler = (
  req: unknown,
  res: unknown,
  next?: (err?: unknown) => void,
) => void;

type NestApiExports = {
  getNestExpressHandler: () => Promise<ExpressHandler>;
};

const globalForNestBridge = globalThis as typeof globalThis & {
  __momkenNestApiExports?: NestApiExports;
};

function ensureNestApiBuilt(nodeRequire: NodeRequire): string | null {
  const apiDirs = [
    path.resolve(process.cwd(), "apps/api"),
    path.resolve(process.cwd(), "../api"),
    path.resolve(process.cwd(), "../../api"),
  ];
  for (const apiDir of apiDirs) {
    const tsconfigBuild = path.join(apiDir, "tsconfig.build.json");
    if (!fs.existsSync(/*turbopackIgnore: true*/ tsconfigBuild)) {
      continue;
    }
    const handlerPath = path.join(apiDir, "dist/nest-handler.js");
    if (fs.existsSync(/*turbopackIgnore: true*/ handlerPath)) {
      return handlerPath;
    }
    try {
      const tscBin = nodeRequire.resolve("typescript/bin/tsc", {
        paths: [apiDir, process.cwd(), path.resolve(apiDir, "../web")],
      });
      execFileSync(process.execPath, [tscBin, "-p", tsconfigBuild], {
        cwd: apiDir,
        stdio: "inherit",
      });
      if (fs.existsSync(/*turbopackIgnore: true*/ handlerPath)) {
        return handlerPath;
      }
    } catch (err) {
      console.error("[nest-bridge] on-demand apps/api build failed:", err);
    }
  }
  return null;
}

function loadNestApiExports(): NestApiExports {
  if (globalForNestBridge.__momkenNestApiExports) {
    return globalForNestBridge.__momkenNestApiExports;
  }
  const nodeRequire = createRequire(path.join(process.cwd(), "package.json"));
  const candidates = [
    path.resolve(process.cwd(), "apps/api/dist/nest-handler.js"),
    path.resolve(process.cwd(), "../api/dist/nest-handler.js"),
    path.resolve(process.cwd(), "../../api/dist/nest-handler.js"),
    "@momken/api",
  ];
  const loadErrors: string[] = [];

  const tryLoad = (candidate: string): NestApiExports | null => {
    if (!candidate.startsWith("@") && !fs.existsSync(/*turbopackIgnore: true*/ candidate)) {
      return null;
    }
    try {
      const mod = nodeRequire(/*turbopackIgnore: true*/ candidate) as NestApiExports;
      if (typeof mod?.getNestExpressHandler === "function") {
        globalForNestBridge.__momkenNestApiExports = mod;
        return mod;
      }
    } catch (err) {
      loadErrors.push(`${candidate}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return null;
  };

  for (const candidate of candidates) {
    const loaded = tryLoad(candidate);
    if (loaded) return loaded;
  }

  // If dist/ was missing (e.g. cold boot before workspace build), compile apps/api once on-demand
  const builtHandlerPath = ensureNestApiBuilt(nodeRequire);
  if (builtHandlerPath) {
    const loaded = tryLoad(builtHandlerPath);
    if (loaded) return loaded;
  }

  const detail = loadErrors.length > 0 ? ` (${loadErrors.join("; ")})` : "";
  throw new Error(
    `Unable to load @momken/api NestJS handler. Build apps/api first (\`npm run build --workspace=apps/api\`).${detail}`,
  );
}

function createSyntheticRequest(opts: {
  method: string;
  targetPath: string;
  headers: Record<string, string>;
  rawHeaders: string[];
  proto: string;
  ip: string;
  bodyBuffer: Buffer | null;
}) {
  const sock = Object.assign(new EventEmitter(), {
    remoteAddress: opts.ip,
    encrypted: opts.proto === "https",
    writable: true,
    readable: true,
    destroy: () => {},
    setTimeout: () => {},
  });

  const req = new http.IncomingMessage(sock as unknown as net.Socket);
  req.method = opts.method;
  req.url = opts.targetPath;
  req.headers = opts.headers;
  req.rawHeaders = opts.rawHeaders;
  req.httpVersion = "1.1";
  req.httpVersionMajor = 1;
  req.httpVersionMinor = 1;

  Object.assign(req, {
    originalUrl: opts.targetPath,
    ip: opts.ip,
    protocol: opts.proto,
  });

  if (opts.bodyBuffer && opts.bodyBuffer.length > 0) {
    req.push(opts.bodyBuffer);
  }
  req.push(null);
  req.complete = true;

  return req;
}

function createSyntheticResponse(onCommit: (res: SyntheticResponse) => void) {
  const headerMap = new Map<string, { name: string; value: string | string[] }>();
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let committed = false;

  const res = new EventEmitter() as SyntheticResponse;

  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      streamController = controller;
    },
    cancel: () => {
      res.writableEnded = true;
      res.emit("close");
    },
  });

  const toUint8Array = (chunk: unknown, encoding?: BufferEncoding): Uint8Array | null => {
    if (chunk == null) return null;
    if (Buffer.isBuffer(chunk)) return new Uint8Array(chunk);
    if (chunk instanceof Uint8Array) return chunk;
    return Buffer.from(String(chunk), encoding ?? "utf8");
  };

  const commitHeaders = () => {
    if (committed) return;
    committed = true;
    res.headersSent = true;
    onCommit(res);
  };

  // Assign all ServerResponse properties & methods as own properties on the instance
  // so Express's `Object.setPrototypeOf(res, app.response)` keeps our hooks active while
  // still providing `res.json`, `res.send`, `res.cookie`, `res.redirect`, etc.
  Object.assign(res, {
    statusCode: 200,
    statusMessage: "OK",
    headersSent: false,
    writableEnded: false,
    finished: false,
    locals: {},
    socket: { writable: true },

    getReadableStream: () => stream,

    setHeader(name: string, value: number | string | readonly string[]) {
      const lower = name.toLowerCase();
      const normalized: string | string[] = Array.isArray(value)
        ? value.map(String)
        : String(value);
      headerMap.set(lower, { name, value: normalized });
      return res;
    },

    appendHeader(name: string, value: string | readonly string[]) {
      const prev = res.getHeader(name);
      if (prev === undefined) {
        return res.setHeader(name, value);
      }
      const prevArr = Array.isArray(prev) ? prev.map(String) : [String(prev)];
      const addArr = Array.isArray(value) ? value.map(String) : [String(value)];
      return res.setHeader(name, [...prevArr, ...addArr]);
    },

    getHeader(name: string) {
      return headerMap.get(name.toLowerCase())?.value;
    },

    getHeaders() {
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of headerMap.entries()) {
        out[k] = v.value;
      }
      return out;
    },

    getHeaderNames() {
      return Array.from(headerMap.keys());
    },

    hasHeader(name: string) {
      return headerMap.has(name.toLowerCase());
    },

    removeHeader(name: string) {
      headerMap.delete(name.toLowerCase());
    },

    writeHead(
      statusCode: number,
      statusMessageOrHeaders?: string | Record<string, number | string | readonly string[]>,
      maybeHeaders?: Record<string, number | string | readonly string[]>,
    ) {
      res.statusCode = statusCode;
      let headersObj: Record<string, number | string | readonly string[]> | undefined;
      if (typeof statusMessageOrHeaders === "string") {
        res.statusMessage = statusMessageOrHeaders;
        headersObj = maybeHeaders;
      } else if (statusMessageOrHeaders && typeof statusMessageOrHeaders === "object") {
        headersObj = statusMessageOrHeaders;
      }
      if (headersObj) {
        for (const [k, v] of Object.entries(headersObj)) {
          res.setHeader(k, v);
        }
      }
      commitHeaders();
      return res;
    },

    flushHeaders() {
      commitHeaders();
    },

    toFetchHeaders() {
      const headers = new Headers();
      for (const entry of headerMap.values()) {
        if (Array.isArray(entry.value)) {
          for (const item of entry.value) {
            headers.append(entry.name, item);
          }
        } else {
          headers.set(entry.name, entry.value);
        }
      }
      if (!headers.has("cache-control")) {
        headers.set("Cache-Control", "no-store");
      }
      return headers;
    },

    write(
      chunk: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void,
    ) {
      const encoding = typeof encodingOrCb === "string" ? encodingOrCb : undefined;
      const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;
      commitHeaders();
      const bytes = toUint8Array(chunk, encoding);
      if (bytes && bytes.byteLength > 0 && !res.writableEnded) {
        try {
          streamController?.enqueue(bytes);
        } catch {
          // stream already closed
        }
      }
      callback?.();
      return true;
    },

    end(
      chunkOrCb?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void,
    ) {
      if (typeof chunkOrCb === "function") {
        (chunkOrCb as () => void)();
        chunkOrCb = undefined;
      }
      const encoding = typeof encodingOrCb === "string" ? encodingOrCb : undefined;
      const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;
      commitHeaders();
      const bytes = toUint8Array(chunkOrCb, encoding);
      if (bytes && bytes.byteLength > 0 && !res.writableEnded) {
        try {
          streamController?.enqueue(bytes);
        } catch {
          // stream closed
        }
      }
      if (!res.writableEnded) {
        res.writableEnded = true;
        res.finished = true;
        try {
          streamController?.close();
        } catch {
          // already closed
        }
        res.emit("finish");
        res.emit("close");
      }
      callback?.();
      return res;
    },
  });

  return res;
}

type SyntheticResponse = EventEmitter & {
  statusCode: number;
  statusMessage: string;
  headersSent: boolean;
  writableEnded: boolean;
  finished: boolean;
  locals: Record<string, unknown>;
  socket: { writable: boolean };
  getReadableStream: () => ReadableStream<Uint8Array>;
  setHeader: (name: string, value: number | string | readonly string[]) => SyntheticResponse;
  appendHeader: (name: string, value: string | readonly string[]) => SyntheticResponse;
  getHeader: (name: string) => string | string[] | undefined;
  getHeaders: () => Record<string, string | string[]>;
  getHeaderNames: () => string[];
  hasHeader: (name: string) => boolean;
  removeHeader: (name: string) => void;
  writeHead: (
    statusCode: number,
    statusMessageOrHeaders?: string | Record<string, number | string | readonly string[]>,
    maybeHeaders?: Record<string, number | string | readonly string[]>,
  ) => SyntheticResponse;
  flushHeaders: () => void;
  toFetchHeaders: () => Headers;
  write: (
    chunk: unknown,
    encodingOrCb?: BufferEncoding | (() => void),
    cb?: () => void,
  ) => boolean;
  end: (
    chunkOrCb?: unknown,
    encodingOrCb?: BufferEncoding | (() => void),
    cb?: () => void,
  ) => SyntheticResponse;
};

async function tryUpstreamProxy(
  request: Request,
  targetPath: string,
  bodyBuffer: Buffer | null,
): Promise<Response | null> {
  const apiBase = process.env.API_INTERNAL_URL?.trim();
  if (!apiBase) return null;

  const targetUrl = `${apiBase.replace(/\/+$/, "")}${targetPath}`;
  const headers = new Headers();
  for (const [k, v] of request.headers.entries()) {
    const lower = k.toLowerCase();
    if (lower === "host" || lower === "content-length" || lower === "connection") {
      continue;
    }
    headers.set(k, v);
  }
  const reqUrl = new URL(request.url);
  if (!headers.has("x-forwarded-proto")) {
    headers.set("x-forwarded-proto", reqUrl.protocol.replace(":", "") || "http");
  }
  if (!headers.has("x-forwarded-host")) {
    const reqHost = request.headers.get("host");
    if (reqHost) headers.set("x-forwarded-host", reqHost);
  }

  const method = request.method.toUpperCase();
  const init: RequestInit = {
    method,
    headers,
    cache: "no-store",
    redirect: "manual",
  };
  if (method !== "GET" && method !== "HEAD" && bodyBuffer) {
    init.body = new Uint8Array(bodyBuffer);
  }

  try {
    const upstream = await fetch(targetUrl, init);
    const outHeaders = new Headers();
    upstream.headers.forEach((value, key) => {
      if (key.toLowerCase() === "set-cookie") return;
      outHeaders.set(key, value);
    });
    for (const setCookie of upstream.headers.getSetCookie()) {
      outHeaders.append("Set-Cookie", setCookie);
    }
    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  } catch {
    return null;
  }
}

export async function dispatchToNestApi(
  request: Request,
  overridePath?: string,
): Promise<Response> {
  try {
    const reqUrl = new URL(request.url);
    const targetPath = overridePath ?? `${reqUrl.pathname}${reqUrl.search}`;

    const method = request.method.toUpperCase();
    let bodyBuffer: Buffer | null = null;
    if (method !== "GET" && method !== "HEAD") {
      const ab = await request.arrayBuffer();
      bodyBuffer = ab.byteLength > 0 ? Buffer.from(ab) : null;
    }

    const upstreamResponse = await tryUpstreamProxy(request, targetPath, bodyBuffer);
    if (upstreamResponse) {
      return upstreamResponse;
    }

    const headersObj: Record<string, string> = {};
    const rawHeaders: string[] = [];
    request.headers.forEach((value, key) => {
      headersObj[key.toLowerCase()] = value;
      rawHeaders.push(key, value);
    });

    if (bodyBuffer && !headersObj["content-length"]) {
      headersObj["content-length"] = String(bodyBuffer.byteLength);
      rawHeaders.push("content-length", String(bodyBuffer.byteLength));
    }

    if (!headersObj["x-forwarded-host"]) {
      let candidateHost = "";
      if (headersObj["host"] && !headersObj["host"].startsWith("127.0.0.1") && !headersObj["host"].startsWith("localhost")) {
        candidateHost = headersObj["host"];
      } else if (headersObj["origin"]) {
        try { candidateHost = new URL(headersObj["origin"]).host; } catch {}
      } else if (headersObj["referer"]) {
        try { candidateHost = new URL(headersObj["referer"]).host; } catch {}
      } else if (headersObj["host"]) {
        candidateHost = headersObj["host"];
      }
      if (candidateHost) {
        headersObj["x-forwarded-host"] = candidateHost;
        rawHeaders.push("x-forwarded-host", candidateHost);
      }
    }

    if (!headersObj["x-forwarded-proto"]) {
      const isHttps =
        Boolean(headersObj["origin"]?.startsWith("https://")) ||
        Boolean(headersObj["referer"]?.startsWith("https://")) ||
        reqUrl.protocol === "https:";
      const resolvedProto = isHttps ? "https" : "http";
      headersObj["x-forwarded-proto"] = resolvedProto;
      rawHeaders.push("x-forwarded-proto", resolvedProto);
    }

    const proto =
      headersObj["x-forwarded-proto"]?.split(",")[0]?.trim() ||
      reqUrl.protocol.replace(":", "") ||
      "http";
    const clientIp =
      headersObj["x-forwarded-for"]?.split(",")[0]?.trim() ||
      headersObj["x-real-ip"] ||
      "127.0.0.1";

    const { getNestExpressHandler } = loadNestApiExports();
    const expressApp = await getNestExpressHandler();

    const synReq = createSyntheticRequest({
      method,
      targetPath,
      headers: headersObj,
      rawHeaders,
      proto,
      ip: clientIp,
      bodyBuffer,
    });

    return await new Promise<Response>((resolve) => {
      let resolved = false;
      const synRes = createSyntheticResponse((committedRes) => {
        if (resolved) return;
        resolved = true;
        const body = method === "HEAD" ? null : committedRes.getReadableStream();
        resolve(
          new Response(body, {
            status: committedRes.statusCode,
            statusText: committedRes.statusMessage,
            headers: committedRes.toFetchHeaders(),
          }),
        );
      });

      const onAbort = () => {
        synReq.emit("close");
        synRes.emit("close");
        synRes.end();
      };
      if (request.signal) {
        if (request.signal.aborted) {
          onAbort();
        } else {
          request.signal.addEventListener("abort", onAbort, { once: true });
        }
      }

      expressApp(synReq, synRes, (err?: unknown) => {
        if (!synRes.writableEnded) {
          if (err) {
            synRes.statusCode = 500;
            synRes.setHeader("Content-Type", "application/json");
            synRes.end(JSON.stringify({ error: "Internal server error" }));
          } else {
            synRes.statusCode = 404;
            synRes.setHeader("Content-Type", "application/json");
            synRes.end(JSON.stringify({ error: "Not found" }));
          }
        }
      });
    });
  } catch (err) {
    console.error("[nest-bridge] dispatch failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Backend dispatch error" },
      { status: 500 },
    );
  }
}
