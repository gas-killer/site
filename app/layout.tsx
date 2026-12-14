import type React from "react"
import "./globals.css"
import type { Metadata } from "next"
import localFont from "next/font/local"
import { RootProvider } from "fumadocs-ui/provider/next"

// Self-hosted (latin subset from Google Fonts) rather than next/font/google: Turbopack fetches Google's CSS at
// build time and fails when Google answers with /l/font?kit=…&skey=… URLs, which it sometimes does on Vercel.
// Only the latin subset is here (English and Western European accents like é, ü, ñ). Letters outside it, such as
// latin-ext (ł, ő, ş), Greek, Cyrillic and Vietnamese, render in a fallback font. The same holds for app/life/page.tsx.
const spaceGrotesk = localFont({
  src: "../public/fonts/SpaceGrotesk-latin-var.woff2",
  weight: "300 700",
  variable: "--font-sans",
  display: "swap",
})

const chakraPetch = localFont({
  src: [
    { path: "../public/fonts/ChakraPetch-latin-400.woff2", weight: "400", style: "normal" },
    { path: "../public/fonts/ChakraPetch-latin-400-italic.woff2", weight: "400", style: "italic" },
    { path: "../public/fonts/ChakraPetch-latin-500.woff2", weight: "500", style: "normal" },
    { path: "../public/fonts/ChakraPetch-latin-500-italic.woff2", weight: "500", style: "italic" },
    { path: "../public/fonts/ChakraPetch-latin-600.woff2", weight: "600", style: "normal" },
    { path: "../public/fonts/ChakraPetch-latin-600-italic.woff2", weight: "600", style: "italic" },
    { path: "../public/fonts/ChakraPetch-latin-700.woff2", weight: "700", style: "normal" },
    { path: "../public/fonts/ChakraPetch-latin-700-italic.woff2", weight: "700", style: "italic" },
  ],
  variable: "--font-display",
  display: "swap",
})

const magz = localFont({
  src: "../public/fonts/Magz.otf",
  variable: "--font-magz",
  display: "swap",
})

export const metadata: Metadata = {
  title: "Gas Killer - Cheaper, safer smart contracts without rewriting them",
  description:
    "Secure contracts shouldn't cost more. Gas Killer simulates transactions off-chain and writes back only the essential state changes, replacing expensive computation with aggregate signature verification.",
  metadataBase: new URL("https://gaskiller.xyz"),
  // Mobile browsers otherwise turn every displayed address (a user's own email, mostly) into a mailto link.
  formatDetection: { email: false },
  openGraph: {
    title: "Gas Killer",
    description: "Secure contracts shouldn't cost more.",
    url: "https://gaskiller.xyz",
    siteName: "Gas Killer",
    images: [
      {
        url: "/brand/og-image.png",
        width: 1200,
        height: 630,
        alt: "Gas Killer",
      },
    ],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Gas Killer",
    description: "Secure contracts shouldn't cost more.",
    images: ["/brand/og-image.png"],
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${chakraPetch.variable} ${magz.variable} dark`}
      suppressHydrationWarning
    >
      <body className={spaceGrotesk.className}>
        <RootProvider theme={{ forcedTheme: "dark" }}>{children}</RootProvider>
      </body>
    </html>
  )
}
