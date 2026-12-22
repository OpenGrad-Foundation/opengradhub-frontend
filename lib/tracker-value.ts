import { english, type Translate } from "./i18n/core";

/**
 * One way to render a tracker cell value as text. Pure (no React) so the editable
 * grid and the read-only student profile stay in agreement about what a stored
 * value looks like — a multiselect, a boolean and an unset field should not read
 * differently depending on which page you are on.
 */
export function displayCellValue(value: unknown, t: Translate = english): string {
  if (value == null || value === "") return "-";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "-";
  if (typeof value === "boolean") return value ? t("Yes") : t("No");
  return String(value);
}

/** Only web addresses become links; other cell values remain ordinary text. */
export function trackerLinkHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const href = value.trim();
  if (!/^https?:\/\//i.test(href)) return null;
  try {
    const url = new URL(href);
    return url.hostname ? href : null;
  } catch {
    return null;
  }
}
