# AGENTS.md

A personal studio of isolated React components. `apps/web/src/live/` is the catalog that ships. `apps/web/src/experimental/` is a local-only place to tune an idea before Make Live writes it into Live.

- Finish only when `bun run check` passes. When you change Live, run `bun run check:built` too: it builds the site and drives it in a browser. Fix what they flag; never weaken a check or add an exception to get past one.
- Never commit secrets.
- Comment only what the code cannot say, and delete whatever your change leaves unused. `bun run format` lays out what `format:check` flags; `bun run unused -- --fix` stops exporting what no other module imports, then `bun run typecheck` names what that left dead.
- The F1 car in `apps/web/src/live/shaders/F1Aero` is the McLaren MCL40 as raced in late 2026, never the launch car. Its `CAR.md` says which upgrade package each part comes from: read it before you change the car, and update it when you do.
