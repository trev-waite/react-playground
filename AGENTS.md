# AGENTS.md

A personal studio of isolated React components. `apps/web/src/live/` is the catalog that ships. `apps/web/src/experimental/` is a local-only place to tune an idea before Make Live writes it into Live.

- Finish only when `bun run check` passes. When you change Live, run `bun run check:built` too: it builds the site and drives it in a browser. Fix what they flag; never weaken a check or add an exception to get past one.
- Never commit secrets.
- Comment only what the code cannot say, and delete whatever your change leaves unused.
