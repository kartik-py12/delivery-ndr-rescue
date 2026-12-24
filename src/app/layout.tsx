import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Noto_Sans, Noto_Sans_Devanagari, Noto_Sans_Tamil } from "next/font/google";
import { THEME_SCRIPT } from "@/components/theme/theme-script";
import "./globals.css";

const geist = Geist({ variable: "--font-geist", subsets: ["latin"], display: "swap" });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], display: "swap" });
// The customer chat uses Noto so Latin, Devanagari and Tamil share one optical size and weight.
const notoSans = Noto_Sans({ variable: "--font-noto", subsets: ["latin"], display: "swap" });
const notoDeva = Noto_Sans_Devanagari({ variable: "--font-noto-deva", subsets: ["devanagari"], display: "swap" });
const notoTamil = Noto_Sans_Tamil({ variable: "--font-noto-tamil", subsets: ["tamil"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "Dellivery NDR Rescue", template: "%s · Dellivery NDR Rescue" },
  description: "Rescue failed cash-on-delivery shipments over chat in English, Hindi, Hinglish and Tamil, with idempotent write-back to the TMS.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0c0f" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets the class before hydration, so the server and client markup differ by design.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geist.variable} ${mono.variable} ${notoSans.variable} ${notoDeva.variable} ${notoTamil.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full bg-canvas text-ink">{children}</body>
    </html>
  );
}
