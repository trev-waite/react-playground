import type { ReactNode } from "react";
import { RollingNumber } from "@/live/kit/RollingNumber/RollingNumber";
import styles from "./PrimaryButton.module.css";

type PrimaryButtonProps = {
  children: ReactNode;
  count?: number;
  suffix?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
};

export function PrimaryButton({
  children,
  count,
  suffix,
  onClick,
  disabled,
}: PrimaryButtonProps) {
  return (
    <button
      type="button"
      className={styles.button}
      onClick={onClick}
      disabled={disabled}
    >
      <span className={styles.label}>{children}</span>
      {count == null ? null : <span className={styles.count}><RollingNumber value={count} motion="flip" /></span>}
      {suffix == null ? null : <span className={styles.suffix}>{suffix}</span>}
    </button>
  );
}
