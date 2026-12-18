import { dispatchToNestApi } from "@/lib/nest-bridge";

export async function POST(request: Request) {
  return dispatchToNestApi(request);
}
