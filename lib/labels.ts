/**
 * User-facing vocabulary.
 *
 * The product renamed three concepts on screen only — the database, the API
 * contract, the role codes and the URLs still speak the original words:
 *
 *   role code FELLOW      → "School In-Charge"
 *   geo column `district` → "Zone"
 *   "FellowTracker"       → "Task Tracker"
 *
 * Anything a user reads must come from here, so the wire vocabulary and the
 * screen vocabulary can drift apart without a migration. Never map in the
 * other direction: no request body, query key or route may be built from
 * these strings.
 */

import { msg, type Translate } from "./i18n/core";

export const IN_CHARGE = msg("School In-Charge");
export const IN_CHARGE_PLURAL = msg("School In-Charges");
export const IN_CHARGE_LOWER = msg("school in-charge");
export const IN_CHARGE_LOWER_PLURAL = msg("school in-charges");

export const ZONE = msg("Zone");
export const ZONE_PLURAL = msg("Zones");
export const ZONE_LOWER = msg("zone");

export const TRACKER_NAME = msg("Task Tracker");

/**
 * The partner-facing name for the same module.
 *
 * Government and funding officials see this on the one surface they can reach
 * (/dashboard/shared-tracker); internal staff see TRACKER_NAME on theirs. The
 * two surfaces are still different pages — the partner view is a subset someone
 * opted them into, not the tracker — but they now read under the same name, so
 * the word "Fellow" survives nowhere on screen.
 *
 * Kept as its own constant so the partner surface can be renamed again without
 * touching the internal one.
 */
export const PARTNER_TRACKER_NAME = TRACKER_NAME;

/** Role code → screen label. Codes stay as the backend defines them. */
export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: msg("Super Admin"),
  PROGRAM_MANAGER: msg("Program Manager"),
  ZONAL_MANAGER: msg("Zonal Manager"),
  FELLOW: IN_CHARGE,
  STUDENT: msg("Student"),
  GOVERNMENT: msg("Government"),
  FUNDING_PARTNER: msg("Funding Partner"),
};

/** The backend sends these when a question has no subject; real subject names are data and stay as typed. */
const NO_SUBJECT: readonly string[] = [msg("Unknown"), msg("Unspecified")];

export function subjectLabel(subject: string, t: Translate): string {
  return NO_SUBJECT.includes(subject) ? t(subject) : subject;
}

/** `FELLOW` / `Zonal Manager` → `School_In_Charge`-style lookup key. */
function normalise(value: string): string {
  return value.trim().replace(/[\s-]+/g, "_").toUpperCase();
}

/** Title-cases an unknown code so a new backend role still reads sanely. */
function prettify(value: string): string {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Screen label for a role, accepting either the code (`FELLOW`) or the
 * display name the backend already stores (`Fellow`) — the `/me` payload
 * hands us the latter. Unknown roles fall back to a title-cased form rather
 * than leaking a SCREAMING_CASE code into the UI.
 */
export function roleLabel(codeOrName: string | null | undefined, fallback = ""): string {
  if (!codeOrName) return fallback;
  return ROLE_LABELS[normalise(codeOrName)] ?? prettify(codeOrName);
}
