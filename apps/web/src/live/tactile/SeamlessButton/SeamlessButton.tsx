import type { PointerEvent, ReactNode } from "react";
import styles from "./SeamlessButton.module.css";

/** What the fade does besides spread: follows the pointer, heats up, breaks into specks, or runs down the page. */
type Twist = "lean" | "ember" | "grain" | "drip";

type SeamlessButtonProps = {
  children: ReactNode;
  twist?: Twist;
  onClick?: () => void;
  disabled?: boolean;
};

const DRIPS = [0, 1, 2, 3];

/** From -1 to 1 across the button, so the ink is pulled toward wherever the pointer is. */
function lean({ currentTarget: button, nativeEvent: { offsetX, offsetY } }: PointerEvent<HTMLButtonElement>) {
  button.style.setProperty("--lean-x", ((offsetX / button.offsetWidth) * 2 - 1).toFixed(3));
  button.style.setProperty("--lean-y", ((offsetY / button.offsetHeight) * 2 - 1).toFixed(3));
}

function letGo({ currentTarget: button }: PointerEvent<HTMLButtonElement>) {
  button.style.removeProperty("--lean-x");
  button.style.removeProperty("--lean-y");
}

export function SeamlessButton({ children, twist, onClick, disabled }: SeamlessButtonProps) {
  const leans = twist === "lean";
  return (
    <button
      type="button"
      className={styles.button}
      data-twist={twist}
      onClick={onClick}
      onPointerDown={leans ? lean : undefined}
      onPointerMove={leans ? lean : undefined}
      onPointerLeave={leans ? letGo : undefined}
      disabled={disabled}
    >
      {twist ? (
        <span key={twist} className={styles[twist]} aria-hidden="true">
          {twist === "drip" ? DRIPS.map(drip => <span key={drip} />) : null}
        </span>
      ) : null}
      {children}
    </button>
  );
}
