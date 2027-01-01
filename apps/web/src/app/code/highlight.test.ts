import { afterAll, expect, test } from "bun:test";
import { codeBlocks } from "./codeBlocks";
import { highlight } from "./highlight";

const RealWorker = globalThis.Worker;
const sent: string[] = [];
let failures = 0;

/** The real worker, with its first answers turned into failures. */
globalThis.Worker = class extends RealWorker {
  override postMessage(request: { block?: number }) {
    sent.push(request.block === undefined ? "file" : `block ${request.block}`);
    super.postMessage(request);
  }
  override set onmessage(listen: (event: MessageEvent) => void) {
    super.onmessage = ({ data }: MessageEvent) => {
      const answer = failures > 0 ? { id: data.id, block: data.block, error: "Failed" } : data;
      failures--;
      listen({ data: answer } as MessageEvent);
    };
  }
} as typeof Worker;

afterAll(() => {
  globalThis.Worker = RealWorker;
});

const code = Array.from({ length: 120 }, (_, line) => `const line${line} = "${line}";`).join("\n");
const textOf = (lines: { content: string }[][]) => lines.map(line => line.map(run => run.content).join("")).join("\n");

test("a file goes to the worker once, and a block passed over on the way to a later one is still there to ask for", async () => {
  const block = highlight(code, "tsx");
  const last = await block(2);
  const first = await block(0);
  expect([textOf(first), textOf(last)]).toEqual([codeBlocks(code)[0]!, codeBlocks(code)[2]!]);
  expect(sent.splice(0)).toEqual(["file", "block 2", "block 0"]);
});

test("a file the worker failed on is sent again with the next ask", async () => {
  const block = highlight(code, "tsx");
  failures = 1;
  await expect(block(0)).rejects.toThrow("Failed");
  expect(textOf(await block(0))).toBe(codeBlocks(code)[0]!);
  expect(sent.splice(0)).toEqual(["file", "block 0", "file", "block 0"]);
});
