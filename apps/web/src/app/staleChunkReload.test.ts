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

function fakeWindow(storage: () => Storage, { onLine = true } = {}) {
  const events = new EventTarget();
  let reloads = 0;
  const target = {
    addEventListener: events.addEventListener.bind(events),
    get sessionStorage() {
      return storage();
    },
    navigator: { onLine },
    location: { reload: () => void reloads++ },
  } as unknown as Window;
  installStaleChunkReload(target, "/assets/index-AbCd1234.js");
  return {
    failChunk() {
      const event = new Event("vite:preloadError", { cancelable: true });
      events.dispatchEvent(event);
      return event.defaultPrevented;
    },
    get reloads() {
      return reloads;
    },
  };
}

describe("stale chunk reload", () => {
  test("a failed chunk reloads the page once and stops Vite from throwing", () => {
    const page = fakeWindow(memoryStorage);
    expect(page.failChunk()).toBe(true);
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
    expect(first.failChunk()).toBe(true);
    const reloaded = fakeWindow(() => storage);
    expect(reloaded.failChunk()).toBe(false);
    expect(reloaded.reloads).toBe(0);
  });

  test("offline, it leaves the failure alone rather than reload into the browser's offline page", () => {
    const page = fakeWindow(memoryStorage, { onLine: false });
    expect(page.failChunk()).toBe(false);
    expect(page.reloads).toBe(0);
  });

  test("without session storage it never reloads, so it can't loop", () => {
    const page = fakeWindow(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(page.failChunk()).toBe(false);
    expect(page.reloads).toBe(0);
  });
});
