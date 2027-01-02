"use client";

import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTrackerAssignable } from "@/lib/queries/tracker";
import type { TrackerAssignable } from "@/lib/tracker-api";
import { ROLE_LABELS, ZONE } from "@/lib/labels";
import { SearchableSelect } from "@/app/dashboard/analytics/_components/SearchableSelect";
import { useT } from "@/lib/i18n";

function prettyState(s: string | null): string {
  if (!s) return "";
  return s.split("_").map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(" ");
}

const prettyRole = (r?: string | null) => (r ? ROLE_LABELS[r] ?? prettyState(r) : "");

/** "Who fills this in?" — the staff the caller may hand a task to (zonal managers and
 *  in-charges), with filters and a checkbox list + Select-all. The same list for every
 *  Task Target: a tick is a person, and the server turns that person into entries
 *  (their own row for a staff task, one row per school / student they reach otherwise).
 *  Reused by the builder and the "assign to more" flow. Parent owns the selected set.
 *
 *  Programme sits OUTSIDE the State → Zone cascade and ahead of it. It is the broadest
 *  real scope now that it reads the `programmes` entity rather than the legacy
 *  `users.programme` text, so it narrows the geographic options rather than being
 *  narrowed by them — picking a programme should shorten the state list, not leave it
 *  offering states the programme does not run in. */
export function AudiencePicker({
  canAuthor,
  selected,
  onChange,
  programmeId,
  schoolIds,
}: {
  canAuthor: boolean;
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  /** Chosen above the picker (the builder's Programme → Schools cascade): only people in
   *  that programme / covering one of those schools are listed. */
  programmeId?: string;
  schoolIds?: string[];
}) {
  const t = useT();
  const assignable = useTrackerAssignable("fellow", canAuthor);

  const [stateFilter, setStateFilter] = useState("");
  const [districtFilter, setDistrictFilter] = useState("");
  const [programmeFilter, setProgrammeFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [schoolFilter, setSchoolFilter] = useState("");
  const [nameQuery, setNameQuery] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  const uniq = (vals: (string | null | undefined)[]) => Array.from(new Set(vals.filter(Boolean) as string[])).sort();
  const all = useMemo(
    () => (assignable.data ?? []).filter((t) =>
      (!programmeId || t.programmes.some((p) => p.id === programmeId)) &&
      (!schoolIds?.length || (t.schools ?? []).some((s) => schoolIds.includes(s.id)))),
    [assignable.data, programmeId, schoolIds],
  );
  // A person can sit in several programmes (staff seats), so this is membership, not equality.
  const byProgramme = (t: TrackerAssignable) =>
    !programmeFilter || t.programmes.some((p) => p.id === programmeFilter);
  const byState = (t: TrackerAssignable) => !stateFilter || t.state === stateFilter;
  const byDistrict = (t: TrackerAssignable) => !districtFilter || t.district === districtFilter;
  const byRole = (t: TrackerAssignable) => !roleFilter || t.role === roleFilter;
  // A person "has" a school when a pick of them would cover it — their own schools and
  // their subordinates' (server-computed), so a ZM matches the schools under their in-charges.
  const bySchool = (t: TrackerAssignable) => !schoolFilter || (t.schools ?? []).some((s) => s.id === schoolFilter);
  const needle = nameQuery.trim().toLowerCase();
  const byName = (t: TrackerAssignable) => !needle || t.name.toLowerCase().includes(needle);

  // Programme's own options are computed over every person, unfiltered: it is the
  // outermost filter, so nothing downstream may remove a programme from its list.
  const programmeOpts = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of all) for (const p of t.programmes) m.set(p.id, p.name);
    return Array.from(m, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [all]);
  const inProgramme = useMemo(() => all.filter(byProgramme), [all, programmeFilter]);

  const stateOpts = useMemo(() => uniq(inProgramme.map((t) => t.state)), [inProgramme]);
  const districtOpts = useMemo(() => uniq(inProgramme.filter(byState).map((t) => t.district)), [inProgramme, stateFilter]);
  // Role filter only appears when the list actually mixes roles — i.e. a PM/Admin seeing ZMs
  // alongside in-charges. A ZM's list is in-charges only, so it stays hidden.
  const roleOpts = useMemo(() => uniq(all.map((t) => t.role)), [all]);
  // School options come from the people left after the geographic filters, so the
  // dropdown never offers a school that would match nobody in view.
  const schoolOpts = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of inProgramme.filter((t) => byState(t) && byDistrict(t)))
      for (const s of t.schools ?? []) if (!schoolIds?.length || schoolIds.includes(s.id)) m.set(s.id, s.name);
    return Array.from(m, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [inProgramme, stateFilter, districtFilter, schoolIds]);
  const visible = useMemo(
    () => inProgramme.filter((t) => byState(t) && byDistrict(t) && byRole(t) && bySchool(t) && byName(t)),
    [inProgramme, stateFilter, districtFilter, roleFilter, schoolFilter, needle],
  );
  const hiddenPicks = Array.from(selected).filter((id) => !visible.some((t) => t.id === id)).length;
  const allVisiblePicked = visible.length > 0 && visible.every((t) => selected.has(t.id));

  // Narrowing the programme can strip the downstream selections of their meaning —
  // a state the new programme does not run in would filter everything to nothing
  // while still reading as an active choice. Clear them, as State already does.
  const onProgramme = (v: string) => { setProgrammeFilter(v); setStateFilter(""); setDistrictFilter(""); setSchoolFilter(""); setPage(1); };
  const onState = (v: string) => { setStateFilter(v); setDistrictFilter(""); setSchoolFilter(""); setPage(1); };
  const onDistrict = (v: string) => { setDistrictFilter(v); setSchoolFilter(""); setPage(1); };
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange(next);
  };

  const filterClass = "h-9 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-900 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

  return (
    <div>
      <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {!programmeId && programmeOpts.length > 0 && (
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600">{t("Programme")}
            <select value={programmeFilter} onChange={(e) => onProgramme(e.target.value)} className={filterClass}>
              <option value="">{t("All programmes")}</option>
              {programmeOpts.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
            </select>
          </label>
        )}
        {roleOpts.length > 1 && (
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600">{t("Role")}
            <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className={filterClass}>
              <option value="">{t("All roles")}</option>
              {roleOpts.map((r) => <option key={r} value={r}>{t(prettyRole(r))}</option>)}
            </select>
          </label>
        )}
        {stateOpts.length > 0 && (
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600">{t("State")}
            <select value={stateFilter} onChange={(e) => onState(e.target.value)} className={filterClass}>
              <option value="">{t("All states")}</option>
              {stateOpts.map((s) => <option key={s} value={s}>{prettyState(s)}</option>)}
            </select>
          </label>
        )}
        {districtOpts.length > 0 && (
          <label className="flex flex-col gap-1 text-xs font-medium text-gray-600">{t(ZONE)}
            <select value={districtFilter} onChange={(e) => onDistrict(e.target.value)} className={filterClass}>
              <option value="">{t("All districts")}</option>
              {districtOpts.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        )}
        {schoolOpts.length > 0 && (
          <div className="flex flex-col gap-1 text-xs font-medium text-gray-600">{t("School")}
            <SearchableSelect value={schoolFilter} onChange={setSchoolFilter} options={schoolOpts} placeholder={t("All schools")} />
          </div>
        )}
      </div>

      <input
        value={nameQuery}
        onChange={(e) => setNameQuery(e.target.value)}
        placeholder={t("Find a person by name")}
        aria-label={t("Search people by name")}
        className="mb-2 h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
      />
      {assignable.isLoading ? (
        <div className="flex min-h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" /></div>
      ) : visible.length === 0 ? (
        <p className="py-4 text-sm text-gray-500">{t("No staff in your scope for this filter.")}</p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {/* Toggles: a second click takes the same people back out. */}
            <button type="button" aria-pressed={allVisiblePicked}
              onClick={() => onChange(allVisiblePicked
                ? new Set([...selected].filter((id) => !visible.some((t) => t.id === id)))
                : new Set([...selected, ...visible.map((t) => t.id)]))}
              className={"rounded-md border px-2.5 py-1 text-xs font-medium " + (allVisiblePicked ? "border-teal-600 bg-teal-600 text-white" : "border-teal-300 bg-teal-50 text-teal-700 hover:bg-teal-100")}>
              {t(allVisiblePicked ? "Deselect all {count}" : "Select all {count}", { count: visible.length })}
            </button>
            {/* One-click "everyone in this role" — the common case is "all ZMs" or "all
                in-charges", which the Role filter + Select all needs three clicks for. Adds to
                the selection, ignores the other filters on purpose. */}
            {roleOpts.length > 1 && roleOpts.map((r) => {
              const ids = all.filter((t) => t.role === r).map((t) => t.id);
              const plural = prettyRole(r);
              const pluralLabel = plural.toLowerCase().endsWith("s") ? plural : `${plural}s`;
              const on = ids.length > 0 && ids.every((id) => selected.has(id));
              return (
                <button key={r} type="button" aria-pressed={on}
                  onClick={() => onChange(on ? new Set([...selected].filter((id) => !ids.includes(id))) : new Set([...selected, ...ids]))}
                  className={"rounded-md border px-2.5 py-1 text-xs font-medium " + (on ? "border-gray-700 bg-gray-700 text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50")}>
                  {t("All {role} ({count})", { role: t(pluralLabel), count: ids.length })}
                </button>
              );
            })}
          </div>
          <div className="grid max-h-56 gap-1 overflow-auto sm:grid-cols-2">
            {visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((a) => (
              <label key={a.id} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-gray-50">
                <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggle(a.id)} />
                <span className="text-gray-900">{a.name}</span>
                {roleOpts.length > 1 && a.role && (
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-gray-500">{t(prettyRole(a.role))}</span>
                )}
                {a.state && <span className="text-xs text-gray-400">{prettyState(a.state)}</span>}
              </label>
            ))}
          </div>
          {visible.length > PAGE_SIZE && (
            <div className="mt-2 flex items-center justify-between text-xs text-gray-500">
              <span>
                {t("Showing {from}–{to} of {total}", {
                  from: (page - 1) * PAGE_SIZE + 1,
                  to: Math.min(page * PAGE_SIZE, visible.length),
                  total: visible.length,
                })}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="rounded border border-gray-300 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40">{t("Previous")}</button>
                <button type="button" onClick={() => setPage((p) => (p * PAGE_SIZE < visible.length ? p + 1 : p))} disabled={page * PAGE_SIZE >= visible.length} className="rounded border border-gray-300 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40">{t("Next")}</button>
              </div>
            </div>
          )}
        </>
      )}
      {/* Clear lives outside the list so a filter that empties the view cannot strand
          picks the author can no longer see. */}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
        <span>
          {t("{count} selected.", { count: selected.size })}
          {hiddenPicks > 0 && ` ${t("{count} hidden by the filters above.", { count: hiddenPicks })}`}
        </span>
        {selected.size > 0 && (
          <button type="button" onClick={() => onChange(new Set())} className="font-medium text-gray-500 hover:text-gray-800">{t("Clear")}</button>
        )}
      </div>
    </div>
  );
}
