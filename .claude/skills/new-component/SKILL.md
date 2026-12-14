---
name: new-component
description: Pitch, sketch, and polish new Live components with the owner.
argument-hint: "[count | prototype] [category or seed idea]"
disable-model-invocation: true
---

The owner judges by eye, so show ideas early and polish only the ones they keep.

1. **Pitch** twice as many concepts as asked, at most 8, and let the owner pick. Read [taste.md](taste.md) first: never rebuild a rejected idea.
2. **Sketch** each pick straight into Live, rough but working, with no review rounds. For "prototype", `bun run --cwd apps/web prototype new <folder>/<Name>` puts three versions in one card, and `prototype pick <folder>/<Name> <n>` keeps one.
3. **Show** a link to each card on the dev server and wait. Delete what the owner rejects.
4. **Polish** what they keep, checking its motion frame by frame in a production build: add a scenario for it to `apps/web/scripts/motionCheck.ts` and run `bun run --cwd apps/web check:motion`. Grade it against the `ui-golden-rules` skill until it earns 9 out of 10, in at most three review rounds.
5. **Finish** with `bun run --cwd apps/web og:cards` for its link preview, then `bun run check` and `bun run check:built`. Open a PR only when asked.

Record every keep, reject, and correction in taste.md as it happens, in the owner's words.
