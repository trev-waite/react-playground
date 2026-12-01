# React Playground

Personal studio for learning React by building isolated components. The deployed site is branded **Trev’s Studio**; the repo and code keep the React Playground name.

Write a component straight into **Live**, or start it as an idea in **Experimental**, tune it on the shared dock, then **Make Live**; a Live component can move back into Experimental to tune. Live is the published catalog: the component as you last configured it, no playground chrome. Live builds and deploys on its own; Experimental only runs locally.

## Quick start

```bash
bun install
bun run dev
```

- Studio (Live + Experimental): http://localhost:3000
- Local API: http://127.0.0.1:3001 (loopback only)

`bun run build && bun run start` previews the deployable Live app, and `bun run smoke:local` builds it and smoke tests it on a local Worker.

Authoring, export, layout, and commands: [Using the playground](docs/USING_THE_PLAYGROUND.md).

## Adding components

Each component lives in its own folder, `apps/web/src/live/<group>/<Name>/`: the component, a `preview.tsx` whose `meta` sets up its card, and any styles, helpers, and tests. The deck finds the folder by itself, and `bun run test` checks that it fits the card slot and follows the house rules.

With a coding agent, run the `new-component` skill in `.claude/skills/` (`/new-component [count | prototype] [category or seed]`). It works in this order:

1. **Pitch.** It proposes a few concepts and you pick.
2. **Sketch.** It builds a rough working version and starts the dev server so you can look.
3. **Polish.** It works through your notes and checks every state: light and dark, phone, reduced motion, and frame rate.
4. **Review.** Graded review rounds must reach 9/10.
5. **Ship.** It opens a PR.

A prototype builds one idea three ways in one card, with arrows to cycle through them. You pick one and the card becomes that version:

```bash
bun run --cwd apps/web prototype new text/InkBloom --size tall   # one card, versions in v1/ v2/ v3/
bun run --cwd apps/web prototype pick text/InkBloom 2            # keep version 2, delete the others
```

What lands and what doesn't is kept in [taste.md](.claude/skills/new-component/taste.md). How a component fills its card is in [mechanics.md](.claude/skills/new-component/mechanics.md).
