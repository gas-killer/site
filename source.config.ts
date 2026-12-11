import { defineCollections, defineDocs, defineConfig, frontmatterSchema } from "fumadocs-mdx/config"
import { z } from "zod"

/**
 * Content source for the docs at `/docs`. MDX guides and the generated OpenAPI
 * reference both live under `content/docs`. The default frontmatter schema
 * already preserves the `_openapi` field that the generated API pages rely on.
 */
export const docs = defineDocs({
  dir: "content/docs",
  docs: {
    schema: frontmatterSchema.extend({
      // A page whose instructions need the service, shown with a dormant notice while it's down
      // (lib/service-status.ts). A string replaces the notice's default text with what fails on that page; it's
      // shown as plain text, not Markdown.
      // Generated API pages don't need it: everything under api/ counts as dormant (lib/docs-dormant.ts).
      dormant: z.union([z.boolean(), z.string()]).optional(),
    }),
  },
})

/**
 * One page per protocol at `/protocols/<slug>`: the measured transaction behind the homepage card's figure and a
 * breakdown of where the saving comes from, drawn from gas-analyzer's protocol reports and surveys.
 */
export const protocols = defineCollections({
  type: "doc",
  dir: "content/protocols",
  schema: frontmatterSchema.extend({
    name: z.string(),
    area: z.string(),
    // The headline figure, as on the homepage card.
    saving: z.number(),
    network: z.string(),
    fn: z.string(),
    tx: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    gasUsed: z.number(),
    saved: z.number(),
    // Contracts the saving depends on settling too (nested settlement), preselected in the analyzer.
    owned: z.string().optional(),
    // False when the browser analyzer can't run the transaction yet.
    analyzer: z.boolean().default(true),
    // False takes the protocol off the site (its homepage card, its page and its analyzer example) while its
    // figure doesn't hold up under the current analyzer. The page stays here for when it's measured again.
    listed: z.boolean().default(true),
  }),
})

export default defineConfig()
