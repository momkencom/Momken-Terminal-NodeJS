import { NextRequest, NextResponse } from "next/server";

const UPSTREAM_BASE = (
  process.env.INTERNAL_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://127.0.0.1:3000"
).replace(/\/+$/, "");

async function proxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const search = req.nextUrl.search || "";
  const targetUrl = `${UPSTREAM_BASE}/api/${path.join("/")}${search}`;

  const headers = new Headers();
  for (const [key, value] of req.headers.entries()) {
    const lower = key.toLowerCase();
    if (lower === "host" || lower === "connection" || lower === "content-length") continue;
    headers.set(key, value);
  }
  headers.set("origin", UPSTREAM_BASE);

  const init: RequestInit = {
    method: req.method,
    headers,
    redirect: "manual",
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.arrayBuffer();
  }

  try {
    const upstream = await fetch(targetUrl, init);
    const resHeaders = new Headers();
    const contentType = upstream.headers.get("content-type");
    if (contentType) resHeaders.set("content-type", contentType);
    const setCookies =
      typeof upstream.headers.getSetCookie === "function"
        ? upstream.headers.getSetCookie()
        : upstream.headers.get("set-cookie")
          ? [upstream.headers.get("set-cookie")!]
          : [];
    for (const cookie of setCookies) {
      resHeaders.append("set-cookie", cookie);
    }

    const body = await upstream.arrayBuffer();
    return new NextResponse(body, {
      status: upstream.status,
      headers: resHeaders,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: "Backend API unreachable",
        detail: err instanceof Error ? err.message : "Network error",
      },
      { status: 502 },
    );
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
