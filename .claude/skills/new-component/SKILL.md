---
name: new-component
description: Invent and build new Live components for this playground, from pitch to a merge-ready PR. Use when asked to create, add, or come up with new components, card ideas, text effects, or art pieces, or to publish one to Live.
argument-hint: "[count | prototype] [category or seed idea]"
---

# New Component

The owner judges ideas quickly and by eye, so show them early and polish only the ones they keep.

- [taste.md](taste.md): what the owner keeps and rejects. Read it before pitching.
- [mechanics.md](mechanics.md): how a component fills a card, and what the checks enforce. Follow it while building.
- [brief.md](brief.md): briefs for builder and reviewer subagents.

`/new-component [count | prototype] [category or seed]`: count defaults to 1. A category (text, art, instrument, input, background, loader) or a seed ("letters that burn away") narrows the pitch. "Surprise me" skips the pick. "Prototype" builds three versions of one idea in one card.

## Flow

1. **Survey.** Read `apps/web/src/live/order.ts` and every `preview.tsx` `meta`. Note which categories, palettes, and sizes are thin.
2. **Pitch.** Offer twice as many concepts as asked, at most 8. For each give a name, one sentence a stranger understands, the palette in both themes, the gestures, and the closest kept card. Ask with a multi-select question tool (up to 4 options a question); without one, list them and wait. On "surprise me", pick the strongest and say why.
3. **Sketch.** Build each pick straight into Live (mechanics.md). Keep it rough but working: the look, the main gesture, light and dark. No review rounds yet. For several at once, run one builder per component in its own worktree (brief.md). When the owner asks for a prototype, see [Prototype](#prototype) instead.
4. **Show.** Run `bun run dev` and give each card's link: `http://localhost:3000/<folder>/<Name>`. If the owner is on a phone, run `bun run --cwd apps/web dev --host` instead and also give its Network URL. Wait for feedback. Rework what they want changed. For a rejected component, delete its folder, its `order.ts` entry, and any link-preview image.
5. **Polish.** Work through the owner's notes in order. Verify with the `ui-verification` skill (its methods only; the review loop is step 6) and the `ui-animation-performance` checklist. Without those skills, use `docs/standards/quality-and-verification.md` and the Motion section of `docs/BEST_PRACTICES.md`. Check every state in mechanics.md "Look at it" and hold 60 fps on an integrated GPU.
6. **Review.** Grade each component yourself from production-build screenshots and slow-motion filmstrips. Score the ten `ui-golden-rules` pass, partial, or fail (any fail caps the grade at 8), and give an experience grade out of 10. Then run fresh reviewer rounds (brief.md). A component passes at reviewer ≥ 9 and your own ≥ 9. After 3 reviewer rounds, if the findings are edge cases no visitor would notice, pass it on your 9 plus no visitor-visible bug, and say so.
7. **Ship.** Run the final checks in mechanics.md, then `/ship` when the owner asks.

## Prototype

Three takes on one idea, in one card, with arrows to cycle through them. Start from the owner's idea; without one, pitch (step 2) and prototype the pick. This replaces Sketch.

1. Run `bun run --cwd apps/web prototype new <folder>/<Name> [--size small|wide|tall|large]`. It writes the card, adds it to `order.ts` where the grid still packs, and puts three stubs in `v1/`, `v2/`, and `v3/`. The card's `<Name>.tsx` shows one version at a time through the kit's `Versions` pager.
2. Fill each version as a full sketch. They share the card's surface, so vary the form, motion, and gesture, not the palette. Each folder stands alone: import from `./` or `@/live/`, never `../`.
3. Show it as in step 4, describing each version in one line.
4. When they choose, run `bun run --cwd apps/web prototype pick <folder>/<Name> <n>`. The chosen version becomes `<Name>.tsx` and the others are deleted. Rewrite `preview.tsx`'s description and surface for it, then continue with Polish.

`check:deploy` fails any build that still shows several versions, so a prototype can't ship.

## Rules

- Stay inside the card: never change the deck's slot, spacing, or markup. Only the card's ground colour may change.
- Before you pitch, check each idea against taste.md's Avoid list and ledger. Never rebuild a rejected idea.
- Record every keep, reject, and owner correction in taste.md when it happens, with the reason in the owner's words.
- Done means `bun run lint`, `bun run typecheck`, and `bun run test` pass and you have looked at every state.
