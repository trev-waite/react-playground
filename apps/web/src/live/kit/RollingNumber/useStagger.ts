import { useState } from "react";
import { staggerFrom } from "./stagger";

/** How long each character of `text` waits before it rolls to its latest change, from the last character back. */
export function useStagger(text: string): number[] {
  const [turn, setTurn] = useState({ from: text, to: text });
  if (turn.to !== text) setTurn({ from: turn.to, to: text });
  return staggerFrom(turn.from, turn.to);
}
