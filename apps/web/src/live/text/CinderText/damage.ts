export type Damage = { left: number; top: number; right: number; bottom: number };

export function resetDamage(rect: Damage): void {
  rect.left = Infinity;
  rect.top = Infinity;
  rect.right = -Infinity;
  rect.bottom = -Infinity;
}

export function emptyDamage(): Damage {
  return { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
}

export function includeDamage(rect: Damage, left: number, top: number, right: number, bottom: number): void {
  rect.left = Math.min(rect.left, left);
  rect.top = Math.min(rect.top, top);
  rect.right = Math.max(rect.right, right);
  rect.bottom = Math.max(rect.bottom, bottom);
}
