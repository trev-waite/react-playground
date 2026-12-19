# AGENTS.md

A personal studio of isolated React components. `apps/web/src/live/` is the catalog that ships. `apps/web/src/experimental/` is a local-only place to tune an idea before Make Live writes it into Live.

- Finish only when `bun run check` passes. When you change Live, run `bun run check:built` too: it builds the site and drives it in a browser. Fix what they flag; never weaken a check or add an exception to get past one.
- A check that fails and then passes on a rerun found a race. Reproduce it with `bun run check:soak <check>` and fix the cause before merging; never add a retry or raise a timeout (see `docs/standards/quality-and-verification.md`).
- Never commit secrets.
- Comment only what the code cannot say, and delete whatever your change leaves unused. `bun run format` lays out what `format:check` flags; `bun run unused -- --fix` stops exporting what no other module imports, then `bun run typecheck` names what that left dead.
