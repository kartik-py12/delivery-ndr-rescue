import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter, Noto_Sans, Noto_Sans_Devanagari, Noto_Sans_Tamil } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const notoSans = Noto_Sans({ variable: "--font-noto", subsets: ["latin"], display: "swap" });
// Indic scripts get their own Noto faces; the font stack falls through to them per glyph.
const notoDeva = Noto_Sans_Devanagari({ variable: "--font-noto-deva", subsets: ["devanagari"], display: "swap" });
const notoTamil = Noto_Sans_Tamil({ variable: "--font-noto-tamil", subsets: ["tamil"], display: "swap" });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "Dellivery NDR Rescue", template: "%s · Dellivery NDR Rescue" },
  description: "Rescue failed cash-on-delivery shipments over chat in English, Hindi, Hinglish and Tamil, with write-back to the TMS.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${notoSans.variable} ${notoDeva.variable} ${notoTamil.variable} ${mono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-white text-zinc-900">{children}</body>
    </html>
  );
}
