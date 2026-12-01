# Using the playground

Persistence: [Experimental Projects](IDEA_PERSISTENCE.md). Conventions: [BEST_PRACTICES](BEST_PRACTICES.md). GPU: [WebGPU with vgpu](WEBGPU.md).

## Experimental vs Live

**Experimental** is WIP and runs only under `bun run dev`. Toggle **Live / Experimental** at the top. **Save** (`⌘S`) writes `apps/web/src/experimental/ideas/<Name>/` (`project.json` + `source.tsx`); dropping a `source.tsx` there on disk works too. **Make Live** asks for a Live folder and writes a portable component with the current slider numbers baked in; after that, **Update Live** rewrites that component and leaves the rest of its folder alone.

**Live** shows one component per page. Scroll, swipe, use the arrow keys, or use the pager to move to the next one. The grid button shrinks the page into its tile and pulls the rest of the catalog in around it; click a tile, or press Esc, to zoom back in. Each card has its own URL (`/navigation/MenuPill`; a family card is its folder, `/controls`), a tile is a real link to it, and Back returns from a page to the grid. It sits beside the Live / Experimental toggle locally and alone at the top center when deployed.

**Live** entries live at `apps/web/src/live/<group>/<Name>/`. `preview.tsx` only mounts the component (see `buttons/PrimaryButton`). Do not put WIP in `live/shells/` or ship authoring controls in Live.

### Cards

`preview.tsx` exports a typed `meta` to present its card:

```tsx
export const meta: CardMeta = {
  title: "Primary Button",
  size: "tall", // small 1×1 (default), wide 2×1, tall 1×2, large 2×2
  description: "Digits roll to the new count on every press.",
  surface: {
    light: { swatch: "paper", content: ["#171c25"] },
    dark: { swatch: "orange", content: ["#171c25"] },
  },
  reset: "reset", // or "replay": a footer button that remounts the card
};
```

**Code.** Every card's footer has a Code button that opens the component's source in a sheet with a copy button: each component as one `<Name>.tsx` to paste (`vite/oneFile.ts`). The build starts from `<Name>.tsx` and inlines every file in its folder that it imports, directly or not, and any other Live component it imports from `@/live/…`. Clashing names are renamed, imports merged, and helpers only its tests used dropped. A CSS module becomes a class map plus a stylesheet the file adds to the page once, with class and keyframe names scoped as the build scopes them. A Web Worker it starts by URL stays a second file. `preview.tsx`, tests, and staging styles stay out. So name the component's file after its folder, keep demo-only code in `preview.tsx`, import helpers by name (not `* as`), and import other Live components as `@/live/<folder>/<Name>/<Name>`. `vite/oneFile.test.ts` type-checks every component's one file. The build publishes each card's source at `/code/<slug>.json` for the sheet and `/code/<slug>.md` to download (the dev server serves both fresh), and the sheet fetches it, and starts the highlighter, only when a reader reaches for the button. If it cannot load, a toast says so instead of the sheet (`app/code/useCodeSheet.ts`): its Try again fetches again, up to five times before it asks for a refresh.

**Agent prompt.** The sheet's Prompt button copies a short prompt for a coding agent to bring the card's components into the reader's project unchanged (`app/code/agentPrompt.ts`): its title, its `description` as the overview, links to `/code/<slug>.md` and the live page, and three steps: download the source, copy it in as is (changing only what it needs to run, plus anything the reader asks), then compare it with the live version. Keep it that way when you edit it: never ask the agent to fit the component to the project's own style or conventions, which would change how it looks. That file holds the one-file component and names what it needs but leaves out: npm packages, and studio modules such as `@/gpu` (`vite/codeMarkdown.ts`). Nothing to write per component; a clear `description` is what makes the prompt useful.

The site has a light and a dark theme and follows the system's. A sun/moon button beside the back pill lets a visitor override it; it is built but stays hidden until `VITE_THEME_TOGGLE=on`. `surface` is required: for each site theme, a `swatch` from the shared palette in `src/lib/cardSwatches.ts` (paper, night, orange, blue, and green on both sites) and `content`, the component's main colors on it, which must stand 3:1 apart from the swatch. Each swatch already stands apart from the site canvas and sets the footer ink. `src/live/surfaces.test.ts` checks every card. Make Live writes a starting pair to tune; the `new-component` skill walks through choosing one.

Keep `meta` a plain literal, with no variables, spreads, or calls. The build reads it without running the preview, so every card lays out at once and shows a loading shimmer until its own component arrives; a slow one, such as a shader, never holds up the rest.

**Families.** Add `apps/web/src/live/<group>/family.ts` exporting a `FamilyMeta` (`title` plus the same fields) to show every component in that folder together on one card, as in `apps/web/src/live/controls/`. The family owns the card's look, so its members export a `FamilyMemberMeta` with just a `title`. Member slugs such as `/controls/Switch` open the family card.

**Order.** Cards appear in the order listed in `apps/web/src/live/order.ts`, then any unlisted cards alphabetically. The grid packs each card into the first cell it fits, so list wide cards before narrow ones and start a tall card at the beginning of a row to avoid holes.

## Export

Copy the Live folder into another app, or copy each file from the card's Code sheet. Keep the component and `*.module.css`; drop `preview.tsx` unless you want the demo. GPU components also need `vgpu` and `apps/web/src/gpu/`.

## Layout

```
apps/web/src/
  main.tsx        dev server → StudioApp, build → LiveApp
  app/            Live app (deployable)
  studio/         dev-only shell: Live + Experimental
  experimental/   Experimental page and ideas
  live/           published components
apps/api          Bun HTTP (3001), local only: ideas + Make Live
packages/api      PlaygroundApi contract + HTTP client
```

The studio talks only to `PlaygroundApi` (`apps/web/src/lib/playgroundApi.ts`) through the dev server's `/api` proxy (`API_PROXY_TARGET`, or `VITE_API_URL` to skip it).

## Commands

The repo pins **Bun 1.4**. Prefer `./node_modules/.bin/bun` for tests and one-off commands.

| Command | What it does |
|---------|----------------|
| `bun run dev` | Studio + local API |
| `bun run test` | All package tests |
| `bun run typecheck` | Strict TypeScript |
| `bun run lint` | oxlint: React, accessibility, and leftover-code rules |
| `bun run build` / `bun run start` | Build and preview the deployable Live app |
| `bun run --cwd apps/web og:cards [slug…]` | Draw each card's link-preview image into `apps/web/public/og/`, or only the named cards' (`og:cards dither/EPaper text/FlipDots`) |
| `bun run --cwd apps/web prototype new <folder>/<Name>` / `pick <folder>/<Name> <n>` | Start a card with three versions to compare, then keep one ([new-component skill](../.claude/skills/new-component/SKILL.md#prototype)) |
| `bun run smoke:local` | Build Live, serve it with `wrangler dev`, run the smoke checks, and stop the server |
| `bun run --cwd apps/web check:routes` | After a build, drive it in a browser: tile links, Back and Forward, paging, and every card's own path |
| `bun run --cwd apps/web check:phone` | After a build, open every card's page on a phone-sized screen, fail if a preview had to shrink to fit, and drag a Spacing Tidy square by touch |
| `bun run --cwd apps/web check:flights` | After a build, fly cards between the grid and their pages on a desktop and a phone, and fail on a landing jump, a late layout, a layout shift around the flight, or a card left hidden |
| `bun run --cwd apps/web check:gpu` | After a build, load it with and without WebGPU and fail unless the GPU library is fetched only where WebGPU exists and every card mounts either way |

## Deploy

Merging to `main` deploys Live to Cloudflare; see [Deployment](DEPLOYMENT.md). Make Live writes source files, so commit them to publish.

Builds use `SITE_URL` for absolute link-preview and canonical URLs and for the sitemap; CI sets it to the production origin. Every card's page has its own title, description, and preview image, so a shared link unfurls as that component: the text comes from the card's `meta`, and the image from `apps/web/public/og/<slug>.png`. Draw a card's image with `bun run --cwd apps/web og:cards <slug>` after adding it or changing how it looks (no slug draws every card); until then the card shares the site's image. The preview assets are `apps/web/public/og.png` (1200×630), the Trev’s Studio card beside the Live grid, and `og.mp4`, a short loop of the Live deck. Re-capture both with `bun run --cwd apps/web og` when the catalog changes (macOS and Google Chrome).

## Stack

Turborepo · Vite · Cloudflare Workers · React 19.2 · CSS Modules · React Router · vgpu (WebGPU) · Bun API
