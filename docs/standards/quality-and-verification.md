# Quality & Verification

- Test meaningful behavior and important edge cases rather than implementation details.
- Investigate failures instead of bypassing checks.
- Report incomplete verification or unresolved limitations clearly.

## Web test placement

- Keep units beside the code. Live accepts only units.
- Put shared checks in `src/lint/catalog/` for cards and `src/lint/app/` for the app.
- Use `*.integration.test.ts` outside Live for runtime tests. Tests in `scripts/` and `vite/` are integrations.

## Flaky checks

A check that fails once and passes on a rerun has found a race, in the page or in the check. It is a bug report, not bad luck: the reader's phone is often slower than CI.

- When a browser check fails in CI, the job soaks it by itself: the "Soak the checks that failed" step runs it again and says whether it fails every time (a bug) or only sometimes (a race), with the failures grouped by their first error. Locally, `bun run build`, then `bun run check:soak <check>` does the same, several runs at once.
- Fix the cause, then soak again until every run passes. If it is the page, fix the page; if it is the check, make it wait for what the page shows.
- A rerun may unblock a deploy, but the race still gets found and fixed. Never add a retry, raise a timeout, or skip the step to get past one.
- Checks wait on the page: a locator, `waitForFunction`, or a polled condition, never a sleep. Time is only the point when it is the reader's own pacing (a finger resting before it lifts) or a span in which something must not happen; those sleeps carry a `clock-allow: <reason>` comment, which the browser checks lint (`apps/web/src/lint/checks.test.ts`) requires.
- Read the page only once it has rendered what you read: right after `goto`, the deck may not have its cards yet.
- Find and read an element the page may replace in one page call (`page.evaluate` or `waitForFunction`). `locator.evaluate` finds the element and reads it in two round trips, and an element swapped out in between, as the code highlighter swaps its tokens, reads as unstyled.
