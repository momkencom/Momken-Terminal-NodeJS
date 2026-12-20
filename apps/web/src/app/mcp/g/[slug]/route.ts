import { type NextRequest } from "next/server";
import { dispatchToNestApi } from "@/lib/nest-bridge";

export async function GET(request: NextRequest) {
  return dispatchToNestApi(request);
}

export async function POST(request: NextRequest) {
  return dispatchToNestApi(request);
}

export async function DELETE(request: NextRequest) {
  return dispatchToNestApi(request);
}

export async function OPTIONS(request: NextRequest) {
  return dispatchToNestApi(request);
}
