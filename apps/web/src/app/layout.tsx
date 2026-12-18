import type { Metadata, Viewport } from "next";
import { Providers } from "./providers";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Momken Terminal",
    template: "%s · Momken Terminal",
  },
  description: "Enterprise infrastructure operations workspace to connect devices with Connector Agent and manage containers, secrets, and MCP access.",
  applicationName: "Momken Terminal",
  keywords: ["Connector Agent", "device management", "Docker", "monitoring", "tasks", "infrastructure"],
  openGraph: {
    title: "Momken Terminal",
    description: "Connect your devices. Manage your infrastructure.",
    type: "website",
    siteName: "Momken Terminal",
  },
  twitter: {
    card: "summary_large_image",
    title: "Momken Terminal",
    description: "Connect your devices. Manage your infrastructure.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafc" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1120" },
  ],
};

const localeInitScript = `(function(){try{var l=localStorage.getItem("momken-locale");if(l==="en"||l==="ar"){document.documentElement.lang=l;document.documentElement.dir=l==="ar"?"rtl":"ltr";}}catch(e){}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: localeInitScript }} />
      </head>
      <body className="min-h-svh font-sans antialiased">
        <Providers>
          {children}
          <Toaster position="top-center" richColors closeButton />
        </Providers>
      </body>
    </html>
  );
}
