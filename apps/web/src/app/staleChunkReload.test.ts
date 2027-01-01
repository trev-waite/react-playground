import { describe, expect, test } from "bun:test";
import { claimReload, installStaleChunkReload } from "./staleChunkReload";

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: key => items.get(key) ?? null,
    key: index => [...items.keys()][index] ?? null,
    removeItem: key => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

function fakeWindow(storage: () => Storage, { onLine = true, build = "/assets/index-AbCd1234.js" } = {}) {
  const events = new EventTarget();
  let reloads = 0;
  const target = {
    addEventListener: events.addEventListener.bind(events),
    get sessionStorage() {
      return storage();
    },
    navigator: { onLine },
    location: { origin: "https://studio.test", reload: () => void reloads++ },
  } as unknown as Window;
  installStaleChunkReload(target, build);
  return {
    failChunk() {
      const event = new Event("vite:preloadError", { cancelable: true });
      events.dispatchEvent(event);
      return event.defaultPrevented;
    },
    click(link: { origin: string; target?: string }, keys: { metaKey?: boolean } = {}) {
      const event = Object.assign(new Event("click"), keys);
      Object.defineProperty(event, "target", { value: { closest: () => link } });
      events.dispatchEvent(event);
    },
    show: (persisted: boolean) => void events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted })),
    get reloads() {
      return reloads;
    },
  };
}

describe("stale chunk reload", () => {
  test("a failed chunk reloads the page once and still lets the import reject", () => {
    const page = fakeWindow(memoryStorage);
    expect(page.failChunk()).toBe(false);
    expect(page.reloads).toBe(1);
  });

  test("a build reloads once per tab, and the next build may reload again", () => {
    const storage = memoryStorage();
    expect(claimReload(() => storage, "/assets/index-AbCd1234.js")).toBe(true);
    expect(claimReload(() => storage, "/assets/index-AbCd1234.js")).toBe(false);
    expect(claimReload(() => storage, "/assets/index-EfGh5678.js")).toBe(true);
  });

  test("a chunk that fails again after the reload is left to fail", () => {
    const storage = memoryStorage();
    const first = fakeWindow(() => storage);
    first.failChunk();
    expect(first.reloads).toBe(1);
    const reloaded = fakeWindow(() => storage);
    reloaded.failChunk();
    expect(reloaded.reloads).toBe(0);
  });

  test("old and new builds taking turns during a rollout reload once each, then stop", () => {
    const storage = memoryStorage();
    const builds = ["/assets/index-Old11111.js", "/assets/index-New22222.js"];
    const reloads = [0, 1, 2, 3].map(turn => {
      const page = fakeWindow(() => storage, { build: builds[turn % 2] });
      page.failChunk();
      return page.reloads;
    });
    expect(reloads).toEqual([1, 1, 0, 0]);
  });

  test("offline, it leaves the failure alone rather than reload into the browser's offline page", () => {
    const page = fakeWindow(memoryStorage, { onLine: false });
    page.failChunk();
    expect(page.reloads).toBe(0);
  });

  test("on the way to another site, chunks Safari cancels don't reload the page back", () => {
    const page = fakeWindow(memoryStorage);
    page.click({ origin: "https://home.test" });
    page.show(false);
    page.failChunk();
    expect(page.reloads).toBe(0);
    page.show(true);
    page.failChunk();
    expect(page.reloads).toBe(1);
  });

  test("a link that keeps this page open leaves the reload on", () => {
    for (const [link, keys] of [
      [{ origin: "https://studio.test" }, {}],
      [{ origin: "https://home.test", target: "_blank" }, {}],
      [{ origin: "https://home.test" }, { metaKey: true }],
    ] as const) {
      const page = fakeWindow(memoryStorage);
      page.click(link, keys);
      page.failChunk();
      expect(page.reloads).toBe(1);
    }
  });

  test("without session storage it never reloads, so it can't loop", () => {
    const page = fakeWindow(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    page.failChunk();
    expect(page.reloads).toBe(0);
  });
});
