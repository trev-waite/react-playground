import type { RaceCar } from "./raceCar";

export function driverKeys(root: HTMLElement, car: RaceCar) {
  const events = new AbortController();
  const { signal } = events;
  const heldKeys = new Set<string>();
  function driveKey(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    const down = event.type === "keydown";
    if (down && (event.metaKey || event.ctrlKey || event.altKey || !/^[wasdqe]$/.test(key))) return;
    // A pedal or steering key held since before this attached only ever sends repeats. Auto lap ends on a fresh press.
    if (event.repeat && (car.state.auto || /[qe]/.test(key) || heldKeys.has(key))) return;
    if (!down && !heldKeys.delete(key)) return;
    event.preventDefault();
    if (key === "q" || key === "e") {
      car.press(key === "q" ? "down" : "up");
      return;
    }
    if (down) heldKeys.add(key);
    if (!down && car.state.auto) return;
    if (key === "w" || key === "s") {
      car.set({ throttle: Number(heldKeys.has("w")), brake: Number(heldKeys.has("s")) });
    } else car.keys(Number(heldKeys.has("d")) - Number(heldKeys.has("a")));
  }
  function releaseKeys() {
    if (!heldKeys.size) return;
    if (!car.state.auto) {
      if (heldKeys.has("w") || heldKeys.has("s")) car.set({ throttle: 0, brake: 0 });
      if (heldKeys.has("a") || heldKeys.has("d")) car.keys(null);
    }
    heldKeys.clear();
  }
  root.addEventListener("keydown", driveKey, { signal });
  window.addEventListener("keyup", driveKey, { signal });
  window.addEventListener("blur", releaseKeys, { signal });
  return () => {
    events.abort();
    releaseKeys();
  };
}
