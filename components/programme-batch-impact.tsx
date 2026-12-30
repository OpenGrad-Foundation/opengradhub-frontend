"use client";

import type { BatchImpact } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";

const labels = { courses: msg('Course'), assignments: msg('Assignment'), resources: msg('Resource') };
function impactKey(item: BatchImpact) { return `${item.kind ?? 'courses'}:${item.id ?? item.course_id}`; }
export function mergeBatchImpacts(groups: BatchImpact[][]): BatchImpact[] {
  return [...new Map(groups.flat().map(item => [impactKey(item), item])).values()];
}
export function BatchImpactNotice({ items }: { items: BatchImpact[] }) {
  const t = useT();
  if (!items.length) return <p style={{ fontSize: 12, color: '#067a45' }}>{t("No programme content loses edit access.")}</p>;
  return <div style={{ border: '1px solid #f59e0b', borderRadius: 8, padding: 12, fontSize: 13, background: 'rgba(245,158,11,0.06)' }}>
    <strong>{t("This removes edit rights from another programme.")}</strong>{' '}
    {t.n(items.length, "Attaching these batches shares {count} content item across programmes. Their owners keep ownership and lose editing:", "Attaching these batches shares {count} content items across programmes. Their owners keep ownership and lose editing:")}
    <ul style={{ margin: '8px 0 0 18px' }}>
      {items.map(item => <li key={impactKey(item)}>{t(labels[item.kind ?? 'courses'])}: {item.title} <span style={{ opacity: 0.7 }}>— {item.owner_programme}</span></li>)}
    </ul>
  </div>;
}
