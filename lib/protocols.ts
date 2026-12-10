import { protocols } from "collections/server"

/** The protocols the site shows. One whose figure doesn't hold up is unlisted (`listed` in source.config.ts). */
export const listedProtocols = protocols.filter((p) => p.listed)
