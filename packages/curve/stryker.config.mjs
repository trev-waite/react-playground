/** Mutation testing for the checks: `bun run mutate`. Too slow for CI; run it after changing how a check decides. */
export default {
  testRunner: "command",
  commandRunner: { command: "bun test src/analyze.test.ts src/golden.test.ts src/trace.test.ts src/properties.test.ts" },
  // The sampler runs as source in a page, where Stryker's instrumentation does not exist; record.ts is covered end to end.
  mutate: ["src/analyze.ts", "src/checks.ts", "src/series.ts", "src/trace.ts"],
  coverageAnalysis: "off",
  // Bun runs the TypeScript itself, so there is no tsconfig for Stryker to rewrite in its sandbox.
  tsconfigFile: "none",
  reporters: ["clear-text", "progress"],
  clearTextReporter: { allowColor: false, logTests: false },
  concurrency: 6,
  tempDirName: "../../node_modules/.cache/stryker",
  cleanTempDir: "always",
};
