import type React from "react"
import "./globals.css"
import type { Metadata } from "next"
import localFont from "next/font/local"
import { RootProvider } from "fumadocs-ui/provider/next"

// Self-hosted rather than next/font/google: Turbopack fetches Google's CSS at build time and fails when Google
// answers with /l/font?kit=…&skey=… URLs, which it sometimes does on Vercel. These are the complete upstream files
// (floriankarsten/space-grotesk, cadsondemak/Chakra-Petch, JetBrains/JetBrainsMono; all OFL-1.1), not Google's
// latin subsets, so every letter each font has renders in it.
const spaceGrotesk = localFont({
  src: "../public/fonts/SpaceGrotesk-var.woff2",
  weight: "300 700",
  variable: "--font-sans",
  display: "swap",
})

const chakraPetch = localFont({
  src: [
    { path: "../public/fonts/ChakraPetch-Regular.woff2", weight: "400", style: "normal" },
    { path: "../public/fonts/ChakraPetch-Italic.woff2", weight: "400", style: "italic" },
    { path: "../public/fonts/ChakraPetch-Medium.woff2", weight: "500", style: "normal" },
    { path: "../public/fonts/ChakraPetch-MediumItalic.woff2", weight: "500", style: "italic" },
    { path: "../public/fonts/ChakraPetch-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "../public/fonts/ChakraPetch-SemiBoldItalic.woff2", weight: "600", style: "italic" },
    { path: "../public/fonts/ChakraPetch-Bold.woff2", weight: "700", style: "normal" },
    { path: "../public/fonts/ChakraPetch-BoldItalic.woff2", weight: "700", style: "italic" },
  ],
  variable: "--font-display",
  display: "swap",
  // Eight files of ~41KB: preloading them all would put ~330KB on every page. Unpreloaded, a browser fetches
  // only the weights and styles a page actually uses.
  preload: false,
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
