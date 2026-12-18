import { dispatchToNestApi } from "@/lib/nest-bridge";

export async function GET(request: Request) {
  const url = new URL(request.url);
  return dispatchToNestApi(request, `/api/v1${url.search}`);
}

export async function HEAD(request: Request) {
  const url = new URL(request.url);
  return dispatchToNestApi(request, `/api/v1${url.search}`);
}
