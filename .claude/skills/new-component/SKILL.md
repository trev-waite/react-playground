---
name: new-component
description: Invent and build new Live components for this playground, from pitch to a merge-ready PR. Use when asked to create, add, or come up with new components, card ideas, text effects, or art pieces, or to publish one to Live.
argument-hint: "[count | prototype] [category or seed idea]"
---

# New Component

The owner judges ideas quickly and by eye, so show them early and polish only the ones they keep.

- [taste.md](taste.md): what the owner keeps and rejects. Read it before pitching.
- [mechanics.md](mechanics.md): how a component fills a card, and what the checks enforce. Follow it while building.
- [brief.md](brief.md): briefs for a builder subagent, when the owner asks to delegate a build, and for reviewers.

`/new-component [count | prototype] [category or seed]`: count defaults to 1. A category (text, art, instrument, input, background, loader) or a seed ("letters that burn away") narrows the pitch. "Prototype" builds three versions of one idea in one card.

## Flow

1. **Survey.** Read `apps/web/src/live/order.ts` and every `preview.tsx` `meta`. Note which categories, palettes, and sizes are thin.
2. **Pitch.** Offer twice as many concepts as asked, at most 8. For each give a name, one sentence a stranger understands, the palette in both themes, the gestures, and the closest kept card. Ask with a multi-select question tool (up to 4 options a question); without one, list them and wait. On "surprise me", pick the strongest and say why.
3. **Sketch.** Build each pick straight into Live (mechanics.md). Keep it rough but working: the look, the main gesture, light and dark. No review rounds yet. Build them yourself, in this checkout, so the owner can react as each one lands. Don't split components into worktrees of their own. When the owner asks for a prototype, see [Prototype](#prototype) instead.
4. **Show.** Run `bun run dev` and give each card's link: `http://localhost:3000/<folder>/<Name>`. If the owner is on a phone, run `bun run --cwd apps/web dev --host` instead and also give its Network URL. Wait for feedback. Rework what they want changed. For a rejected component, delete its folder, its `order.ts` entry, and any link-preview image. Stop the servers you started once the owner has looked, and never stop one you didn't start.
5. **Polish.** Work through the owner's notes in order, then validate it yourself the way `ui-verification` does, without its review loop (that is step 6):
   - A production build in real Chrome, not the dev server.
   - Frame times measured per frame against `ui-animation-performance`: 60 fps on an integrated GPU.
   - Slow-motion filmstrips of every motion, each frame looked at.
   - Try to break it: interrupt mid-animation, resize, toggle reduced motion, use touch and keys.
   - Every state in mechanics.md "Look at it", then lint, typecheck, and test.
6. **Review.** Start once the owner is happy with how it looks and moves. Grade each component yourself on the reviewer's rubric (brief.md), from your production-build screenshots and filmstrips, then run fresh reviewer rounds. A component passes at reviewer ≥ 9 and your own ≥ 9.
   - **Budget: three rounds per design.** After the third, findings no visitor would notice (a live palette swap in a host page, emulated DPR changes, antialiasing dips in a few frames) don't block: pass on your own 9 with no visitor-visible bug, and list them in the PR as known.
   - **When the owner changes the design mid-review**, stop reviewing, make the change, and run one round on what changed. A design change doesn't restart the count for the parts it didn't touch.
   - **Don't add rounds to find cross-model bugs.** `/ship` runs its own Grok review on a large diff and a Sol pass on commits after it, and a second model catches what more rounds of one model miss.
7. **Ship.** Run the final checks in mechanics.md, then `/ship` when the owner asks. Its reviews come after yours; give it your rounds and final grades for the PR body.

## Prototype

Three takes on one idea, in one card, with arrows to cycle through them. Start from the owner's idea; without one, pitch (step 2) and prototype the pick. This replaces Sketch.

1. Run `bun run --cwd apps/web prototype new <folder>/<Name> [--size small|wide|tall|large]`. It writes the card, adds it to `order.ts` where the grid still packs, and puts three stubs in `v1/`, `v2/`, and `v3/`. The card's `<Name>.tsx` shows one version at a time through the kit's `Versions` pager.
2. Fill each version as a full sketch. They share the card's surface, so vary the form, motion, and gesture, not the palette. Each folder stands alone: import from `./` or `@/live/`, never `../`.
3. Show it as in step 4, describing each version in one line.
4. When they choose one, run `bun run --cwd apps/web prototype pick <folder>/<Name> <n>`. The chosen version becomes `<Name>.tsx` and the others are deleted. Rewrite `preview.tsx`'s description and surface for it, then continue with Polish. Only if the owner asks to keep several, make them a family instead: a new folder with a `family.ts` (a family takes every component in its folder, so not one shared with other cards), a member folder per kept version with a `FamilyMemberMeta` preview, and shared code in `live/kit/`. Then delete the prototype folder and swap its `order.ts` entry for the family's folder. Member sizes: mechanics.md "Fit the card".

`check:deploy` fails any build that still shows several versions, so a prototype can't ship.

## Rules

- Stay inside the card: never change the deck's slot, spacing, or markup. Only the card's ground colour may change.
- Before you pitch, check each idea against taste.md's Avoid list and ledger. Never rebuild a rejected idea.
- Record every keep, reject, and owner correction in taste.md when it happens, with the reason in the owner's words. Corrections about feel count too, such as "the size should not change".
- Visitors copy a component's code, so it carries no comments unless they give instructions for using it or context the code can't show.
- Give a component only the props its card needs. Each extra prop, such as accepting any CSS colour, is surface a reviewer will test for edge cases.
