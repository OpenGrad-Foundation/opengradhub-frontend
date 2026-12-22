import type { Metadata } from "next";
import localFont from "next/font/local";
import { ClerkProvider } from "@clerk/nextjs";
import { Toaster } from "sonner";
import { I18nProvider } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/server";
import { QueryProvider } from "./_components/QueryProvider";
import { QuizSubmitRecovery } from "./_components/QuizSubmitRecovery";
import "./globals.css";
import "katex/dist/katex.min.css";

// Self-hosted from the repo (Montserrat variable font, latin, weights 100-900; licence in
// app/fonts/OFL.txt). No Google Fonts download at build time, which broke Netlify builds.
const montserrat = localFont({
  src: "./fonts/montserrat-latin-wght.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-montserrat",
});

// Fallbacks for Hindi and Tamil text (Noto Sans, OFL). unicode-range means browsers download
// them only when a page actually contains those scripts.
const notoDevanagari = localFont({
  src: "./fonts/noto-sans-devanagari-wght.woff2",
  weight: "100 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-devanagari",
  declarations: [{ prop: "unicode-range", value: "U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+20B9, U+25CC, U+A830-A839, U+A8E0-A8FF" }],
});
const notoTamil = localFont({
  src: "./fonts/noto-sans-tamil-wght.woff2",
  weight: "100 900",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-tamil",
  declarations: [{ prop: "unicode-range", value: "U+0964-0965, U+0B82-0BFA, U+200C-200D, U+20B9, U+25CC" }],
});

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "OpenGradHub",
  description: "OpenGradHub local authentication and dashboard shell",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${montserrat.variable} ${notoDevanagari.variable} ${notoTamil.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <ClerkProvider>
          <I18nProvider locale={locale}>
            <QueryProvider>
              <QuizSubmitRecovery />
              <Toaster position="top-right" richColors />
              {children}
            </QueryProvider>
          </I18nProvider>
        </ClerkProvider>
      </body>
    </html>
  );
}
