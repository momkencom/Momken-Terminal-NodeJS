import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_Arabic, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { Providers } from "./providers";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const ibmPlexSansArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-arabic",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Momken Terminal",
    template: "%s · Momken Terminal",
  },
  description:
    "Cloud-modern infrastructure operations workspace to connect devices with Connector Agent and manage containers, secrets, and MCP access.",
  applicationName: "Momken Terminal",
  keywords: [
    "Connector Agent",
    "device management",
    "Docker",
    "monitoring",
    "tasks",
    "infrastructure",
  ],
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
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f8fc" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0f1c" },
  ],
};

const prefsInitScript = `(function(){try{var s=function(k){try{return localStorage.getItem(k)||sessionStorage.getItem(k)}catch(e){return null}};var l=s("momken-locale");if(l==="en"||l==="ar"){document.documentElement.lang=l;document.documentElement.dir=l==="ar"?"rtl":"ltr";}var d=s("momken-density");if(d==="compact"||d==="comfortable"){document.documentElement.dataset.density=d;}var t=s("momken-theme");if((t==="dark"||t==="light")&&!localStorage.getItem("momken-theme")){try{localStorage.setItem("momken-theme",t);}catch(e){}}}catch(e){}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      data-density="comfortable"
      className={`${plusJakartaSans.variable} ${ibmPlexSansArabic.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: prefsInitScript }} />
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
