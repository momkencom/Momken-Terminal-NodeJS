import { type NextRequest } from "next/server";
import { dispatchToNestApi } from "@/lib/nest-bridge";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return dispatchToNestApi(
    request,
    `/.well-known/${path.join("/")}${request.nextUrl.search}`,
  );
}

export async function OPTIONS(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  return dispatchToNestApi(
    request,
    `/.well-known/${path.join("/")}${request.nextUrl.search}`,
  );
}
