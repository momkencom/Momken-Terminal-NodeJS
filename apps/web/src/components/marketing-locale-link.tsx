"use client";

import Link from "next/link";
import { writeStoredLocale, type Locale } from "@/lib/preferences";

export function MarketingLocaleLink({
  href,
  nextLocale,
  label,
  className,
}: {
  href: string;
  nextLocale: Locale;
  label: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      onClick={() => {
        writeStoredLocale(nextLocale);
      }}
      className={className}
    >
      {label}
    </Link>
  );
}
