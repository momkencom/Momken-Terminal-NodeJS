import { dispatchToNestApi } from "@/lib/nest-bridge";

export async function GET(request: Request) {
  const url = new URL(request.url);
  return dispatchToNestApi(request, `/healthz${url.search}`);
}
