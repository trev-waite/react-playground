# Briefs

Give each subagent a self-contained brief. It has none of your context.

## Builder

Only when the owner asks to delegate a build. The builder works in this checkout, not a worktree of its own, and touches only its component's folder; you place the card in `live/order.ts` and draw its link-preview image. Review its diff before showing the owner.

```md
Build one Live component in this checkout. Touch only its own folder; don't edit live/order.ts, commit, or push.

Read first: AGENTS.md, .claude/skills/new-component/taste.md, .claude/skills/new-component/mechanics.md,
docs/BEST_PRACTICES.md, docs/standards/ui-design.md.

Idea: <Name> at apps/web/src/live/<folder>/<Name>, size <size>. <Two or three sentences on what it is.>
Palette: light <ground / ink / accent>, dark <ground / ink / accent>.
Gestures: <drag, tap, hold, hover, keys>. Reduced motion: <what it shows still>.
Closest kept card: <folder/Name>. Match its quality, not its look.

Stage 1, sketch: the look and main gesture working in light and dark. Then stop and report with
screenshots of the page, tile, phone, and dark theme that you have opened and looked at.
[Prototype: start with `bun run --cwd apps/web prototype new <folder>/<Name> --size <size>`, then fill v1, v2,
and v3 with three distinct takes: <one line each>. Each version folder imports only from ./ or @/live/.]

Stage 2, polish (after the owner's notes): <notes, in their words>. Validate it yourself the way the
`ui-verification` skill does, but skip its review loop, which runs later:
- Use a production build in real Chrome, not the dev server.
- Measure frame times per frame against the `ui-animation-performance` checklist: hold 60 fps on an integrated GPU.
- Make slow-motion filmstrips of the motion and look at every frame.
- Try to break it: interrupt mid-animation, resize, toggle reduced motion, use touch and keys.
- Check every state in mechanics.md "Look at it".
- Get lint, typecheck, and test passing.

Without those skills, follow docs/standards/quality-and-verification.md and the Motion section of
docs/BEST_PRACTICES.md.

Report: what you built, the screenshot and filmstrip paths, frame timings, what you tried to break, and
what you could not verify.
```

## Reviewer

Start a fresh reviewer for each round, set to review only, within the round budget in SKILL.md step 6. Use the brief in the `ui-verification` skill's `references/review-loop.md` (a user skill in `~/.claude/skills`, not listed for invocation) and add the rubric, which you also grade yourself with:

- Judge against `.claude/skills/new-component/taste.md`.
- Fill in a table of the ten `ui-golden-rules`, each pass, partial, or fail; any fail caps the grade at 8.
- Grade each component's look, feel, and performance out of 10.
- Keep deck-wide issues separate from component grades.
- From round 2, include the previous grades, each finding, and what changed for it, or why it was rejected.
- Contrast: hold the strokes that carry the shape and the finished state to 3:1, measured at 1× and 2×. Depth shading, and antialiasing dips in a few transition frames, are partial, not fail.
- Grade the owner's stated decisions for this card (say, which press feedback it has) as decisions, not omissions.
- Review what the card shows. Props it doesn't use get a sanity check, not an edge-case hunt.
- Tell the reviewer to build into its own copy, serve on its own port, leave the owner's dev server alone, and stop what it starts.
