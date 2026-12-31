import { test } from "bun:test";
import { motionProperties } from "../../app/motion/cssMotion";
import { report, sources } from "../source";

test("stylesheets only use motion properties the vocabulary defines", async () => {
  const defined = new Set(Object.keys(motionProperties()));
  const missing: string[] = [];
  for (const { file, text } of await sources(["."], "**/*.css")) {
    for (const [, name] of text.matchAll(/var\((--(?:spring|reduced-motion)-[\w-]+)/g)) {
      if (!defined.has(name!)) missing.push(`${file}: ${name}`);
    }
  }
  report(missing);
});
