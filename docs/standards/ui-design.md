# UI Design

Tokens live in `apps/web/src/app/app.css`; springs live in `apps/web/src/app/motion/transitions.ts`.

1. **Hierarchy.** Use size, weight, color, and position to guide attention.
2. **Spacing.** Use the 8px scale through the `--space-*` tokens.
3. **Grouping.** Keep related elements 8–16px apart and unrelated sections 32–48px apart.
4. **Alignment.** Align to shared edges, baselines, or grids.
5. **Type.** At most 2 font families, 3 weights, and 6 text styles. Line height 1.0–1.2 for headings, 1.4–1.6 for body.
6. **Whitespace.** Let negative space carry balance instead of decoration.
7. **Contrast.** 4.5:1 for normal text, 3:1 for large text.
8. **Interaction.** Touch targets of 44–48px, visible hover and keyboard focus, and clear loading, success, and error states.
9. **Motion.** Reserve space for changing content. Animate only to explain a transition, and honor `prefers-reduced-motion`.
10. **Responsiveness.** Adapt to screen size, orientation, and text scaling.
