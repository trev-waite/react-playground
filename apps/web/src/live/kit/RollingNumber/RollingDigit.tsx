import { useLayoutEffect, useRef } from "react";
import { rollingPlace, type Motion, type Roll } from "./rollingPlace";

type RollingDigitProps = Partial<Roll> & {
  /** One character, or an empty string for none. */
  digit: string;
  motion?: Motion;
  /** Whether the first digit rolls in, rather than being there already. */
  enters?: boolean;
};

/** One character that rolls over to the next. Its place is as wide as the element around it. */
export function RollingDigit({ digit, motion, enters = false, falls = true, delay = 0 }: RollingDigitProps) {
  const place = useRef<HTMLSpanElement>(null);
  const show = useRef<ReturnType<typeof rollingPlace>>(null);

  useLayoutEffect(() => {
    if (!show.current) {
      show.current = rollingPlace(place.current!, motion);
      if (enters) show.current("", { falls, delay });
    }
    show.current(digit, { falls, delay });
  }, [digit, motion, enters, falls, delay]);

  return <span ref={place} />;
}
