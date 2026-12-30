"use client";

import { createContext, use, useContext, useMemo, useState, type ReactNode } from "react";
import { createTranslate, DEFAULT_LOCALE, english, LOCALE_COOKIE, type Locale, type Messages, type Translate } from "./core";

// Each catalogue is its own script file, so browsers download it once and cache it.
const CATALOGUES: Record<Exclude<Locale, "en">, () => Promise<{ default: Messages }>> = {
  hi: () => import("./messages/hi"),
  ta: () => import("./messages/ta"),
};
const NONE: Messages = {};
const loaded: Partial<Record<Locale, Promise<Messages>>> = {};

/** Rejects when the file cannot be downloaded; the next call tries again. */
function loadMessages(locale: Locale): Promise<Messages> {
  if (locale === "en") return (loaded.en ??= Promise.resolve(NONE));
  return (loaded[locale] ??= CATALOGUES[locale]().then(
    (m) => m.default,
    (error: unknown) => {
      delete loaded[locale];
      throw error;
    },
  ));
}

// use() needs the same promise on every render, and a page without its catalogue should still open in English.
const safe: Partial<Record<Locale, Promise<Messages>>> = {};
const messagesOrEnglish = (locale: Locale): Promise<Messages> => (safe[locale] ??= loadMessages(locale).catch(() => NONE));

// Default to English, so components (and tests) work without a provider.
const TranslateContext = createContext<Translate>(english);
const SetLocaleContext = createContext<(locale: Locale) => Promise<void>>(async () => {});

export function I18nProvider({ locale: initial, children }: { locale: Locale; children: ReactNode }) {
  const [active, setActive] = useState<{ locale: Locale; messages: Messages | null }>({ locale: initial, messages: null });
  const messages = active.messages ?? (active.locale === DEFAULT_LOCALE ? NONE : use(messagesOrEnglish(active.locale)));
  const t = useMemo(() => createTranslate(active.locale, messages), [active.locale, messages]);

  // Nothing changes until the catalogue has arrived, and no server round trip is needed: page state is kept.
  const [setLocale] = useState(() => async (locale: Locale) => {
    const next = await loadMessages(locale);
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = locale;
    setActive({ locale, messages: next });
  });

  return (
    <SetLocaleContext.Provider value={setLocale}>
      <TranslateContext.Provider value={t}>{children}</TranslateContext.Provider>
    </SetLocaleContext.Provider>
  );
}

/** Stable until the language changes. */
export function useT(): Translate {
  return useContext(TranslateContext);
}

/** Resolves once the language has changed; rejects, changing nothing, if its catalogue cannot be downloaded. */
export function useSetLocale(): (locale: Locale) => Promise<void> {
  return useContext(SetLocaleContext);
}
