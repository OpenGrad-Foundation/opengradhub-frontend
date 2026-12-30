"use client";

import { Suspense } from "react";
import { DuplicationBrowser } from "@/components/duplication-browser";
import { useT } from "@/lib/i18n";

/** Backwards-compatible entry point for saved quiz duplication links. */
export default function DuplicateQuizBrowsePage() {
  const t = useT();
  return <Suspense fallback={<p>{t("Loading…")}</p>}><DuplicationBrowser kind="quizzes" /></Suspense>;
}
