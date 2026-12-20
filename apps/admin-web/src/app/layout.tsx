import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Momken Cloud Platform — Admin Console",
  description:
    "Platform administration for users, roles, subscription plans, dynamic app marketplace, unified MCP gateways, and audit logs.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}
