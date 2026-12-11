import { createMDX } from "fumadocs-mdx/next"

/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true, // TODO: remove if using Vercel Image Optimization
  },
  // The analyzer reads its .wasm by path, so tracing can't find it alone.
  outputFileTracingIncludes: {
    "/api/analyze": ["./node_modules/@gas-killer/analyzer-wasm/gas_killer_wasm_bg.wasm"],
    "/api/analyze/nested": ["./node_modules/@gas-killer/analyzer-wasm/gas_killer_wasm_bg.wasm"],
    // The share card's font and wordmark, read by path in lib/share-card.tsx.
    "/share/**": ["./public/fonts/*", "./public/brand/gk-wordmark-transparent.png"],
  },
  // `curl -fsSL https://gaskiller.xyz/bash | sh` — the gkvm toolchain installer (gk-run,
  // gk-anvil, the `gk` command, the guest toolchain image). The script lives in
  // gas-killer/gas-analyzer (install-gk.sh); this is only its short name. 307, so the
  // destination can move (→ main once the gkvm work lands) without anyone caching it.
  async redirects() {
    const installer =
      "https://raw.githubusercontent.com/gas-killer/gas-analyzer/RonTuretzky/gkvm-m6-host/install-gk.sh"
    return [
      { source: "/bash", destination: installer, permanent: false },
      { source: "/install.sh", destination: installer, permanent: false },
      // The private ETH demo (gas-killer/anon) used to be proxied here; it's gone with the service, so old links
      // land on the homepage. Temporary, so browsers don't cache it if a demo comes back at /anon.
      { source: "/anon", destination: "/", permanent: false },
      { source: "/anon/:path*", destination: "/", permanent: false },
    ]
  },
}

const withMDX = createMDX()

export default withMDX(nextConfig)
