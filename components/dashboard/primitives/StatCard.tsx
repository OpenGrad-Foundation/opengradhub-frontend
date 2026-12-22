"use client";

import React from 'react';
import Link from 'next/link';
import { useT } from '@/lib/i18n';

type StatCardProps = {
  label: string;
  value: number | string | null;
  helperText?: string;
  delta?: { value: string; direction: 'up' | 'down' | 'flat' };
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  href?: string;
  tone?: 'danger';
};

export default function StatCard({
  label,
  value,
  helperText,
  delta,
  isLoading,
  error,
  onRetry,
  href,
  tone,
}: StatCardProps) {
  const t = useT();
  const display = value === null || value === undefined ? '—' : String(value);
  const danger = tone === 'danger' && !isLoading && !error;

  const body = (
    <>
      {isLoading ? (
        <div data-testid="stat-skeleton" className="h-12 animate-pulse rounded bg-slate-100" />
      ) : error ? (
        <div className="space-y-2">
          <p className="text-sm text-rose-600">{t(error)}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="text-xs font-semibold uppercase tracking-wider text-[var(--teal)]"
            >
              {t('Retry')}
            </button>
          )}
        </div>
      ) : (
        <>
          <div
            className={`text-[32px] font-semibold ${danger ? 'text-rose-600' : 'text-[var(--dark-teal)]'}`}
            style={{ fontFamily: 'var(--font-heading)' }}
          >
            {display}
          </div>
          {delta && (
            <div
              className={`mt-1 text-xs font-semibold ${
                delta.direction === 'up'
                  ? 'text-emerald-600'
                  : delta.direction === 'down'
                  ? 'text-rose-600'
                  : 'text-slate-500'
              }`}
            >
              {delta.value}
            </div>
          )}
          <div className="mt-2 text-xs font-semibold uppercase tracking-[0.2em] text-[rgba(3,72,82,0.6)]">
            {label}
          </div>
          {helperText && (
            <div className="mt-2 text-xs text-slate-500">{helperText}</div>
          )}
        </>
      )}
    </>
  );

  const baseClass = `relative block rounded-[24px] px-6 py-5 shadow-[0_12px_32px_rgba(0,0,0,0.08)] ${
    danger ? 'bg-rose-50 ring-1 ring-rose-200' : 'bg-white'
  }`;

  if (href && !isLoading && !error) {
    return (
      <Link href={href} className={`${baseClass} transition-shadow hover:shadow-[0_16px_40px_rgba(0,0,0,0.14)]`}>
        {body}
      </Link>
    );
  }

  return <div className={baseClass}>{body}</div>;
}
