"use client";

import { SecretsManager } from "@/components/secrets-manager";
import { useLocale } from "@/lib/preferences";

export default function SecuritySecretsPage() {
  const { locale } = useLocale();

  return <SecretsManager locale={locale} view="secrets" />;
}
