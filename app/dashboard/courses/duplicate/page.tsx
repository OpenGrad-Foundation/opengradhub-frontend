'use client';
import { Suspense } from 'react';
import { DuplicationBrowser } from '@/components/duplication-browser';
import { useT } from '@/lib/i18n';
export default function CourseDuplicatePage() {
  const t = useT();
  return <Suspense fallback={<p>{t('Loading…')}</p>}><DuplicationBrowser kind='courses' /></Suspense>;
}
