import { Children, type ReactNode } from "react";

/** Interface languages. To add one, see lib/i18n/README.md. */
export const LOCALES = {
  en: { label: "English", dateLocale: "en-IN" },
  hi: { label: "हिन्दी", dateLocale: "hi-IN" },
  ta: { label: "தமிழ்", dateLocale: "ta-IN" },
} as const;

export type Locale = keyof typeof LOCALES;
/** English text → translated text. English itself needs no catalogue. */
export type Messages = Record<string, string>;
type Params = Record<string, string | number>;
/** A sentence to keep in state and translate when shown: `t(...message)`. */
export type Message = [text: string, params?: Params];

const PLACEHOLDER = /\{(\w+)\}/g;
/** "status::Open" separates meanings that share one English word; the prefix is never shown. */
const MEANING = /^(action|doubt|lock|status|task|verb|verdict)::/;

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "og_locale";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && Object.hasOwn(LOCALES, value);
}

export interface Translate {
  /** Translate English text; unknown text comes back unchanged. */
  (text: string, params?: Params): string;
  /** Plural-aware. `{count}` is filled in; pass a formatted `count` in params to override it. */
  n(count: number, one: string, other: string, params?: Params): string;
  /** Like t(), but placeholders may be React nodes. */
  rich(text: string, nodes: Record<string, ReactNode>): ReactNode[];
  /** Tag for toLocaleDateString & co. English keeps whatever the call site used before. */
  dateLocale(english?: string): string | undefined;
  locale: Locale;
}

/** Marks English text defined outside a component, so the checker finds it. Translate at render with t(). */
export function msg<const S extends string>(text: S): S {
  return text;
}

/** Default for pure helpers in lib/ that take an optional `t`. */
export const english: Translate = /* @__PURE__ */ createTranslate(DEFAULT_LOCALE, {});

export function createTranslate(locale: Locale, messages: Messages): Translate {
  // An API value missing from a label map arrives here as undefined; render nothing, as plain JSX would.
  const lookup = (text: string | undefined): string =>
    text == null ? "" : Object.hasOwn(messages, text) ? messages[text] : text.replace(MEANING, "");

  const t = (text: string, params?: Params): string => {
    const found = lookup(text);
    if (!params) return found;
    return found.replace(PLACEHOLDER, (raw, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : raw,
    );
  };

  return Object.assign(t, {
    n: (count: number, one: string, other: string, params?: Params): string =>
      // Two forms are enough for English, Hindi and Tamil; zero reads as plural in all three.
      t(count === 1 ? one : other, { count, ...params }),
    rich: (text: string, nodes: Record<string, ReactNode>): ReactNode[] =>
      // split() with a capture group alternates literal text and placeholder names; toArray adds React keys.
      Children.toArray(
        lookup(text)
          .split(PLACEHOLDER)
          .map((part, i) => (i % 2 === 0 ? part : Object.hasOwn(nodes, part) ? nodes[part] : `{${part}}`)),
      ),
    dateLocale: (english?: string): string | undefined =>
      locale === "en" ? english : LOCALES[locale].dateLocale,
    locale,
  });
}
