import type { Metadata, Viewport } from "next";
import { MfaReminderBanner } from "@/components/auth/MfaReminderBanner";
import Script from "next/script";
import { headers } from "next/headers";
import { Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import { PwaRegister } from "@/components/shared/PwaRegister";
import { ThemeInit } from "@/components/shared/ThemeInit";
import { GlassFilter } from "@/components/ui/liquid-glass-button";
import "./globals.css";

const THEME_INIT_SCRIPT = `(function() {
  try {
    var stored = localStorage.getItem('aarogya-theme');
    var theme = null;
    if (stored) {
      var parsed = JSON.parse(stored);
      theme = parsed && parsed.state && parsed.state.theme;
    }
    if (!theme) {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {}
})();`;

// Finlandica Text — the product's primary typeface, self-hosted (no external
// CDN) from the variable webfonts. One file covers the full 100–900 weight
// range, with a matching italic. Exposed as --font-finlandica and wired to
// --font-sans in globals.css so all `font-sans` text picks it up.
const finlandica = localFont({
  src: [
    { path: "./fonts/FinlandicaText-Variable.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/FinlandicaText-Italic-Variable.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-finlandica",
  display: "swap",
  // Flagship 5 (6a): not preloaded. Preloading put ~245 KB of fonts (both
  // variable files) ahead of the page's scripts on a slow phone network; with
  // swap the text shows at once, and the italic file loads only if italic text
  // is on the page.
  preload: false,
  // Only what the Latin file lacks (Greek, Cyrillic, rarer signs): without this, any character neither has, such as the
  // Indian language names in the language picker, would fetch it.
  declarations: [{ prop: "unicode-range", value: "U+0180, U+018F, U+0192, U+0197, U+019D, U+01A0-01A1, U+01AF-01B0, U+01B7, U+01C4-01D2, U+01DE-01DF, U+01E4-01EB, U+01EE-01EF, U+01FA-021B, U+0228-022D, U+0230-0233, U+0237, U+0243, U+0259, U+0268, U+0272, U+0292, U+02B9, U+02BC, U+02C6-02C8, U+02D8-02DD, U+0300-0304, U+0306-030C, U+030F, U+0311-0312, U+031B, U+0323, U+0326-0328, U+032E-032F, U+0331, U+0394, U+03A9, U+03BC, U+03C0, U+0400-0479, U+0480-0481, U+048A-04FF, U+0510-0513, U+051C-051D, U+0524-0527, U+0E3F, U+1E04-1E05, U+1E08-1E09, U+1E0C-1E0F, U+1E14-1E17, U+1E1C-1E1D, U+1E20-1E21, U+1E24-1E25, U+1E2A-1E2B, U+1E2E-1E2F, U+1E36-1E37, U+1E3A-1E3B, U+1E3E-1E3F, U+1E42-1E49, U+1E4C-1E53, U+1E5A-1E5B, U+1E5E-1E69, U+1E6C-1E6F, U+1E78-1E7B, U+1E80-1E85, U+1E8E-1E8F, U+1E92-1E93, U+1E97, U+1E9E, U+1EA0-1EF9, U+2070, U+2074-2079, U+2080-2089, U+2113, U+2116, U+212E, U+2153-2154, U+215B-215E, U+2194-2199, U+2202, U+2205-2206, U+220F, U+2211, U+2215, U+2219-221A, U+221E, U+222B, U+25CA, U+A78B-A78C, U+E132-E133, U+FB01-FB02" }],
});

// The Latin part of the same typeface, first in --font-sans: the page downloads 53 KB, not 118 (src/app/fonts/README.md).
const finlandicaLatin = localFont({
  src: [
    { path: "./fonts/FinlandicaText-Latin-Variable.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/FinlandicaText-Italic-Variable.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-finlandica-latin",
  display: "swap",
  preload: false, // as above
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0020-017F, U+2000-206F, U+20A0-20BF, U+2122, U+2190-2193, U+2212, U+2248, U+2260, U+2264-2265, U+25CF, U+2713" }],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  // Flagship 5 (6a): code and figures only; fetched when used, not preloaded.
  preload: false,
});

export const metadata: Metadata = {
  title: "Aarogya AI: India's Health Intelligence Platform",
  description:
    "A unified AI health operating system connecting patients, doctors, hospitals, labs, pharmacies, and insurers across India.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Aarogya",
  },
};

export const viewport: Viewport = {
  themeColor: "#0e7490",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // RAG Phase 7: the request's CSP nonce (src/proxy.ts), for the one inline script; reading it renders every page per
  // request, which a nonce-based policy needs.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={`${finlandicaLatin.variable} ${finlandica.variable} ${geistMono.variable} h-full`} suppressHydrationWarning>
      <body className="min-h-full flex flex-col font-sans antialiased" suppressHydrationWarning>
        <Script id="theme-init" strategy="beforeInteractive" nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* One global instance of the liquid-glass SVG filter (#container-glass),
            referenced by every Button's backdrop-filter — avoids duplicating the
            filter per button. */}
        <GlassFilter />
        {/* Decision 3b: the authenticator setup banner (only while one is due). */}
        <MfaReminderBanner />
        {children}
        <PwaRegister />
        <ThemeInit />
      </body>
    </html>
  );
}
