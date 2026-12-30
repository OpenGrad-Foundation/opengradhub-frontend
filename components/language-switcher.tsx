"use client";

import { useState } from "react";
import { Languages } from "lucide-react";
import { toast } from "sonner";
import { LOCALES, type Locale } from "@/lib/i18n/core";
import { useSetLocale, useT } from "@/lib/i18n";

export default function LanguageSwitcher({ className = "" }: { className?: string }) {
  const t = useT();
  const setLocale = useSetLocale();
  const [pending, setPending] = useState(false);

  async function change(locale: Locale) {
    setPending(true);
    try {
      await setLocale(locale);
    } catch {
      toast.error(t("Could not change the language. Check your connection and try again."));
    } finally {
      setPending(false);
    }
  }

  return (
    <label className={`flex items-center gap-2 text-sm font-medium text-gray-600 ${className}`}>
      <Languages size={16} aria-hidden="true" className="shrink-0" />
      <span className="sr-only">{t("Language")}</span>
      <select
        value={t.locale}
        disabled={pending}
        onChange={(e) => void change(e.target.value as Locale)}
        className="min-w-0 flex-1 cursor-pointer rounded-md border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 disabled:opacity-60"
      >
        {(Object.keys(LOCALES) as Locale[]).map((locale) => (
          <option key={locale} value={locale} lang={locale}>
            {LOCALES[locale].label}
          </option>
        ))}
      </select>
    </label>
  );
}
