# React Playground

A personal studio for learning React by building isolated components. The deployed site is branded **Trev’s Studio**.

Write a component straight into **Live**, or start it as an idea in **Experimental**, tune it on the dock, then **Make Live**. Live builds and deploys on its own; Experimental only runs locally.

```bash
bun install
bun run dev           # studio on http://localhost:3000, local API on http://127.0.0.1:3001
bun run check         # lint, typecheck, and tests
bun run check:built   # build Live, then smoke test it and drive it in a browser
bun run build && bun run start   # preview the deployable app
```

Merging to `main` deploys Live: [Deployment](docs/DEPLOYMENT.md).

## Standards

Consult these only when a change calls for it, and read just the one that fits:

- [Architecture](docs/standards/architecture.md): domain modeling, module boundaries, and when an abstraction is earned.
- [Engineering Principles](docs/standards/engineering-principles.md): first principles, simplicity, and removing what an old design left behind.
- [Working Approach](docs/standards/working-approach.md): understanding before changing, and solving root causes.
- [Quality & Verification](docs/standards/quality-and-verification.md): what to test, and reporting what was not verified.
- [UI Design](docs/standards/ui-design.md): spacing, type, contrast, interaction, and motion.
