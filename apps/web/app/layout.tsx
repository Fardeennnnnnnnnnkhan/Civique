import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Manrope, Noto_Sans_Devanagari, Orbitron } from "next/font/google";
import ErrorWatch from "./components/ErrorWatch";
import LanguageProvider from "./components/LanguageProvider";
import { Toaster } from "react-hot-toast";
import { LOCALE_COOKIE, toLocale } from "../lib/locale";
import en from "../messages/en.json";
import hi from "../messages/hi.json";
import "./globals.css";
import "leaflet/dist/leaflet.css";

const MESSAGES = { en, hi } satisfies Record<string, typeof en>;

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  weight: ["200", "300", "400", "500", "600", "700", "800"],
  display: "swap",
});

const orbitron = Orbitron({
  subsets: ["latin"],
  variable: "--font-orbitron",
  weight: ["400", "500", "600", "700", "800", "900"],
  display: "swap",
});

const devanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  variable: "--font-devanagari",
  weight: ["500", "700", "800"],
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "Civique - Civic Issue Reporting, Verification & Resolution Platform",
  description: "AI-Powered Civic Issue Reporting, Verification & Resolution Platform for Municipalities",
  icons: {
    icon: "/civique.svg",
    shortcut: "/civique.svg",
    apple: "/civique.svg",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = toLocale((await cookies()).get(LOCALE_COOKIE)?.value);

  return (
    <html lang={locale} className={`${manrope.variable} ${orbitron.variable} ${devanagari.variable} h-full antialiased light`}>
      {/* eslint-disable-next-line no-restricted-syntax -- the locked sign-in and sign-up pages inherit these exact colours */}
      <body className="min-h-full flex flex-col bg-white text-[#0f172a] font-sans selection:bg-[#143527] selection:text-white">
        <LanguageProvider locale={locale} messages={MESSAGES[locale]}>
          {children}
          <ErrorWatch />
          <Toaster
            position="bottom-right"
            containerClassName="cq-toasts"
            toastOptions={{
              duration: 5000,
              style: {
                background: 'var(--card)',
                color: 'var(--card-foreground)',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius)',
                boxShadow: 'var(--shadow-floating)',
                fontSize: '14px',
                fontWeight: 600,
                maxWidth: 'min(400px, calc(100vw - 32px))',
              },
              success: { iconTheme: { primary: 'var(--cf-success)', secondary: 'var(--card)' } },
              error: { iconTheme: { primary: 'var(--cf-danger)', secondary: 'var(--card)' } },
            }}
          />
        </LanguageProvider>
      </body>
    </html>
  );
}
