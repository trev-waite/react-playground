export const roof = { x: -6.89, z: 1.59, deck: 5.21, slab: 0.07, fence: 3.31, post: 0.063 };
export const basket = { x: roof.x, y: 7.68, z: -0.82, radius: 0.36, wire: 0.035 };
export const board = { z: -2.83, bottom: 2.31, width: 1.7, height: 1, depth: 0.11 };
export const support = { z: -3, bottom: 0.05, width: 0.14, height: 2.82, depth: 0.17 };
export const radius = 0.154;
export const floor = roof.deck + roof.slab;
export const gravity = 10.2;

const limit = roof.fence - roof.post / 2 - radius;
const ground = floor + radius;
const tube = radius + basket.wire;

// The fastest throw moves less than a third of a ball radius per tick.
export const tick = 1 / 240;

export class Basketball {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  angle = 0;
  spin = 7;
  made = false;
  bank = false;
  iron = false;
  grounded = false;

  private deflect(nx: number, ny: number, nz: number, overlap: number, restitution: number) {
    this.x += nx * overlap;
    this.y += ny * overlap;
    this.z += nz * overlap;
    const speed = this.vx * nx + this.vy * ny + this.vz * nz;
    if (speed >= 0) return;
    const impulse = (1 + restitution) * speed;
    this.vx -= impulse * nx;
    this.vy -= impulse * ny;
    this.vz -= impulse * nz;
  }

  // Closest point on the board or support, including glancing contacts with the edges.
  private box(part: typeof board, rebound: number) {
    const u = this.x - basket.x, v = this.z - (roof.z + part.z);
    const low = roof.deck + part.bottom, high = low + part.height;
    const width = part.width / 2, depth = part.depth / 2;
    if (Math.abs(u) > width + radius || Math.abs(v) > depth + radius || this.y < low - radius || this.y > high + radius) return false;
    const dx = u - Math.max(-width, Math.min(width, u));
    const dz = v - Math.max(-depth, Math.min(depth, v));
    const dy = this.y - Math.max(low, Math.min(high, this.y));
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= radius * radius || !d2) return false;
    const d = Math.sqrt(d2);
    this.deflect(dx / d, dy / d, dz / d, radius - d, rebound);
    return true;
  }

  private hoop(previous: number) {
    if (this.box(board, 0.66)) {
      this.vy *= 0.84;
      this.bank = true;
    }
    const dx = this.x - basket.x, dz = this.z - basket.z, dy = this.y - basket.y;
    if (Math.abs(dy) > tube || Math.abs(dx) > basket.radius + tube || Math.abs(dz) > basket.radius + tube) return;
    const d = Math.sqrt(dx * dx + dz * dz);
    const gap = d - basket.radius;
    const dist2 = gap * gap + dy * dy;
    if (dist2 < tube * tube && dist2 > 0) {
      const dist = Math.sqrt(dist2), scale = gap / (dist * d);
      this.deflect(dx * scale, dy / dist, dz * scale, tube - dist, 0.62);
      this.iron = true;
    }
    if (!this.grounded && !this.made && previous > basket.y && this.y <= basket.y && d < basket.radius) {
      this.made = true;
      this.vy *= 0.8;
      this.vx *= 0.28;
      this.vz *= 0.16;
    }
  }

  advance() {
    const previous = this.y;
    this.x += this.vx * tick;
    this.z += this.vz * tick;
    this.y += (this.vy - 0.5 * gravity * tick) * tick;
    this.vy -= gravity * tick;
    this.angle += this.spin * tick;

    if (this.z < basket.z + basket.radius + tube) {
      if (this.y > basket.y - 0.4) this.hoop(previous);
      this.box(support, 0.56);
    }
    const x = this.x - roof.x, z = this.z - roof.z;
    if (Math.abs(x) > limit) {
      this.x = roof.x + Math.sign(x) * limit;
      if (x * this.vx > 0) this.vx *= -0.54;
    }
    if (Math.abs(z) > limit) {
      this.z = roof.z + Math.sign(z) * limit;
      if (z * this.vz > 0) this.vz *= -0.54;
    }

    if (this.y >= ground || this.vy >= 0) return;
    this.grounded = true;
    // Use the time left after impact, so even a fast bounce clears the deck on this tick.
    const speed = Math.sqrt(Math.max(0, this.vy * this.vy - 2 * gravity * (ground - this.y)));
    const remaining = (2 * (ground - this.y)) / (speed - this.vy);
    const up = speed < 0.35 ? 0 : 0.79 * speed;
    this.y = ground + Math.max(0, (up - gravity * remaining * 0.5) * remaining);
    this.vy = up ? up - gravity * remaining : 0;
    // For a thin shell I = 2mr²/3. A tangential impulse removes 2/5 of contact slip, limited by grip.
    const slip = this.vz - radius * this.spin;
    const grip = Math.min(0.4, (0.34 * (speed + up)) / Math.max(0.001, Math.sqrt(slip * slip + this.vx * this.vx)));
    this.vx *= 1 - grip;
    this.vz -= slip * grip;
    this.spin += (1.5 * slip * grip) / radius;
  }
}
