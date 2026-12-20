import { NextResponse } from "next/server";

function legacyApiMcpNotFound() {
  return NextResponse.json(
    {
      error: "Not Found",
      message: "MCP is served at canonical /mcp, not /api/mcp.",
      canonical_endpoint: "/mcp",
    },
    { status: 404 },
  );
}

export async function GET() {
  return legacyApiMcpNotFound();
}

export async function POST() {
  return legacyApiMcpNotFound();
}

export async function DELETE() {
  return legacyApiMcpNotFound();
}

export async function OPTIONS() {
  return legacyApiMcpNotFound();
}
