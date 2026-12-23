import { redirect } from "next/navigation";
import { EmbeddedAdminConsole } from "@/components/admin/embedded-admin-console";

function getExternalAdminUrl(): string | null {
  const candidate = (
    process.env.ADMIN_APP_URL ||
    process.env.NEXT_PUBLIC_ADMIN_APP_URL ||
    ""
  ).trim();

  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    // Only redirect if explicitly configured with an external public host (never localhost/127.0.0.1)
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname !== "localhost" &&
      parsed.hostname !== "127.0.0.1" &&
      parsed.hostname !== "0.0.0.0"
    ) {
      return parsed.toString();
    }
  } catch {
    // Malformed URL, fall back to embedded console
  }

  return null;
}

export default function AdminWorkspacePage() {
  const externalUrl = getExternalAdminUrl();
  if (externalUrl) {
    redirect(externalUrl);
  }
  return <EmbeddedAdminConsole />;
}
