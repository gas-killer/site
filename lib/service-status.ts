/**
 * The Gas Killer service (router and operators at testnet.gaskiller.xyz) is shut down for now. This flag drives
 * every notice that says so: the docs banner, the `dormant` page callouts, the sidebar badges and the API
 * playground's send button.
 *
 * Turning it back to `false` brings those back to normal, but not what was removed outright while dormant:
 * API key issuance (dashboard panel, /api/keys, lib/router-admin.ts), the /life run route and the /api/proxy
 * playground proxy live in git history.
 */
export const SERVICE_DORMANT: boolean = true

/** Shown in the notices so a reader can tell how long it has been. */
export const DORMANT_SINCE = "December 2026"

export const ROUTER_URL = "https://testnet.gaskiller.xyz"
