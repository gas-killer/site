"use client"

import { createOpenAPIPage } from "fumadocs-openapi/ui"
import { SERVICE_DORMANT } from "@/lib/service-status"

/**
 * Client component that renders an operation's interactive reference (parameters,
 * schemas, and the request playground). The generated API MDX pages pull this in
 * as `OpenAPIPage`; the docs page renderer feeds it the preloaded spec.
 *
 * The playground is off while the service is dormant: its requests would only fail. Turning it back on
 * also needs the same-origin proxy back (app/api/proxy and `proxyUrl` in lib/openapi.ts, in git history).
 */
export const OpenAPIPage = createOpenAPIPage({ playground: { enabled: !SERVICE_DORMANT } })
