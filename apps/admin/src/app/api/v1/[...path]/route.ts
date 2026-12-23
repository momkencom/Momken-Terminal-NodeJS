import { type NextRequest } from "next/server";
import { dispatchToNestApi } from "@/lib/nest-bridge";

async function handle(request: NextRequest) {
  return dispatchToNestApi(request);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
