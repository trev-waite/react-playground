// Offline D3Q19 BGK tunnel. Coordinates in cells, velocity in cells/step.
// Input is a half-car occupancy map, x fastest, then height, then half-span,
// followed by the rear axle, the wheelbase and the front and rear hub heights.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>
using namespace std;
constexpr int X = 160, Y = 32, Z = 32, N = X * Y * Z, Q = 19;
constexpr float U = .04f, tau = .57f, Cs = .16f;
constexpr int dx[] = {0,  1, -1, 0, 0,  0, 0, 1, -1, 1,
                      -1, 1, -1, 1, -1, 0, 0, 0, 0};
constexpr int dy[] = {0, 0, 0, 1, -1, 0, 0,  1, -1, -1,
                      1, 0, 0, 0, 0,  1, -1, 1, -1};
constexpr int dz[] = {0, 0, 0,  0,  0, 1, -1, 0,  0, 0,
                      0, 1, -1, -1, 1, 1, -1, -1, 1};
constexpr float w(int q) {
  return q == 0 ? 1.f / 3 : q <= 6 ? 1.f / 18 : 1.f / 36;
}
struct Cell {
  float f[Q];
};
struct Link {
  int index, q, source, dir;
  float correction;
};
float eq(int q, float rho, float a, float b, float c, float base) {
  float d = dx[q] * a + dy[q] * b + dz[q] * c;
  return w(q) * rho * (base + d * (3 + 4.5f * d));
}
int main(int argc, char **argv) {
  if (argc != 7)
    return 1;
  const float axle = atof(argv[3]), wheelbase = atof(argv[4]),
              hubs[] = {float(atof(argv[5])), float(atof(argv[6]))};
  vector<unsigned char> solid(N);
  FILE *file = fopen(argv[1], "rb");
  if (!file || fread(solid.data(), 1, N, file) != N)
    return 2;
  fclose(file);
  vector<Cell> f(N), g(N);
  vector<Link> links;
  vector<int> active;
  int offset[Q];
  for (int q = 0; q < Q; q++)
    offset[q] = dx[q] + X * (dy[q] + Y * dz[q]);
  // Seal passages one cell wide and high. The lattice cannot resolve them, and
  // the moving road pumps false pressure into them.
  for (bool changed = true; changed;) {
    changed = false;
    for (int p = 0; p < N; p++) {
      int x = p % X, y = p / X % Y, z = p / (X * Y);
      if (solid[p] || !x || x == X - 1 || y == Y - 1 || z == Z - 1)
        continue;
      int walls = 0;
      for (int q = 1; q <= 6; q++)
        if (y + dy[q] >= 0 && z + dz[q] >= 0)
          walls += solid[p + offset[q]] > 0;
      if (walls >= 4)
        solid[p] = changed = true;
    }
  }
  // Seal isolated cavities before applying moving boundaries.
  vector<int> queue{0};
  vector<bool> seen(N);
  seen[0] = true;
  for (size_t i = 0; i < queue.size(); i++) {
    int p = queue[i];
    for (int q = 1; q <= 6; q++) {
      int x = p % X + dx[q], y = p / X % Y + dy[q], z = p / (X * Y) + dz[q],
          j = p + offset[q];
      if (x >= 0 && x < X && y >= 0 && y < Y && z >= 0 && z < Z && !solid[j] &&
          !seen[j]) {
        seen[j] = true;
        queue.push_back(j);
      }
    }
  }
  for (int p = 0; p < N; p++)
    if (!seen[p] && !solid[p])
      solid[p] = 1;
  for (int p = 0; p < N; p++) {
    int x = p % X, y = p / X % Y, z = p / (X * Y);
    for (int q = 0; q < Q; q++)
      f[p].f[q] = g[p].f[q] = w(q);
    if (solid[p] || !x || x == X - 1)
      continue;
    active.push_back(p);
    auto begin = links.size();
    float flux = 0, weight = 0;
    for (int q = 1; q < Q; q++) {
      int j = y - dy[q], k = z - dz[q];
      if (j >= Y || k < 0 || k >= Z) {
        // Specular reflection at the ceiling, symmetry and outer wall.
        int sy = j >= Y ? -dy[q] : dy[q], sz = k < 0 || k >= Z ? -dz[q] : dz[q];
        int r = 1;
        while (dx[r] != dx[q] || dy[r] != sy || dz[r] != sz)
          r++;
        if (j >= 0) {
          int src = x - dx[q] + X * (min(j, Y - 1) + Y * clamp(k, 0, Z - 1));
          if (!solid[src]) {
            links.push_back({p, q, src, r, 0});
            continue;
          }
          links.push_back({p, q, p, q % 2 ? q + 1 : q - 1, 0});
          continue;
        }
      }
      if (j >= 0 && !solid[p - offset[q]])
        continue;
      float a = 0, b = 0;
      if (j < 0)
        a = solid[p + X] ? 0 : U; // road moves at tunnel speed
      else if (solid[p - offset[q]] == 2 && p + offset[q] >= 0 &&
               p + offset[q] < N && !solid[p + offset[q]]) {
        // Rolling tyre velocity at the halfway bounce-back link.
        float h = y + .5f - .5f * dy[q], s = x + .5f - .5f * dx[q] - axle;
        bool front = s < -wheelbase / 2;
        if (front)
          s += wheelbase;
        float radius = hubs[front ? 0 : 1];
        a = U * (1 - h / radius);
        b = U * s / radius;
      }
      links.push_back(
          {p, q, p, q % 2 ? q + 1 : q - 1, 6 * w(q) * (dx[q] * a + dy[q] * b)});
      flux += links.back().correction;
      weight += w(q);
    }
    // A staircase boundary cannot move normally. Remove net mass injection
    // from the moving-wall corrections at each irregular boundary node.
    if (weight > 0)
      for (auto i = begin; i < links.size(); i++)
        if (links[i].source == p &&
            links[i].dir == (links[i].q % 2 ? links[i].q + 1 : links[i].q - 1))
          links[i].correction -= flux * w(links[i].q) / weight;
  }
  vector<Cell> incoming(N);
  vector<bool> boundary(N);
  for (auto l : links)
    boundary[l.index] = true;
  vector<int> interior, edge;
  for (int p : active)
    (boundary[p] ? edge : interior).push_back(p);
  constexpr int bins = 13 * 12 * 12;
  // Save block averages over 0.2 m of free-stream travel, before the
  // two long averaging windows erase coherent downstream fluctuations.
  constexpr int frames = 25;
  static double sums[2][bins][4] = {}, history[frames][bins][4] = {};
  for (int step = 0; step < 4200; step++) {
    float ramp = min(1.f, step / 400.f), u = U * ramp;
    for (int p = 0; p < N; p += X)
      for (int q = 0; q < Q; q++)
        f[p].f[q] = f[p + X - 1].f[q] = eq(q, 1, u, 0, 0, 1 - 1.5f * u * u);
    for (int p : edge)
      for (int q = 0; q < Q; q++) {
        int src = p - offset[q];
        incoming[p].f[q] = src < 0 || src >= N ? 0 : f[src].f[q];
      }
    for (auto l : links)
      incoming[l.index].f[l.q] = f[l.source].f[l.dir] + ramp * l.correction;
    auto collide = [&](int p, bool wall) {
      float r = 0, a = 0, b = 0, c = 0, t[Q];
      for (int q = 0; q < Q; q++) {
        t[q] = wall ? incoming[p].f[q] : f[p - offset[q]].f[q];
        r += t[q];
        a += dx[q] * t[q];
        b += dy[q] * t[q];
        c += dz[q] * t[q];
      }
      a /= r;
      b /= r;
      c /= r;
      float base = 1 - 1.5f * (a * a + b * b + c * c);
      // Smagorinsky closure from the non-equilibrium stress tensor.
      float xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0, delta[Q];
      for (int q = 0; q < Q; q++) {
        float d = delta[q] = t[q] - eq(q, r, a, b, c, base);
        xx += dx[q] * dx[q] * d;
        yy += dy[q] * dy[q] * d;
        zz += dz[q] * dz[q] * d;
        xy += dx[q] * dy[q] * d;
        xz += dx[q] * dz[q] * d;
        yz += dy[q] * dz[q] * d;
      }
      float stress = sqrtf(2 * (xx * xx + yy * yy + zz * zz +
                                2 * (xy * xy + xz * xz + yz * yz)));
      float omega = 2 / (tau + sqrtf(tau * tau + 18 * Cs * Cs * stress / r));
      int x = p % X;
      // Gradually relax the last ten planes to ambient pressure and velocity.
      float sponge = .18f * max(0, x - 149) / 10;
      for (int q = 0; q < Q; q++) {
        float out = t[q] - omega * delta[q];
        g[p].f[q] = out + sponge * (eq(q, 1, u, 0, 0, 1 - 1.5f * u * u) - out);
      }
      if (step % 40 == 0 && (!isfinite(r) || r < .8 || r > 1.2)) {
        fprintf(stderr, "unstable %d %d %d %d %g\n", step, x, p / X % Y,
                p / (X * Y), r);
        exit(3);
      }
      if (step >= 2200 && step % 4 == 0) {
        if (!isfinite(r) || r < .8 || r > 1.2) {
          fprintf(stderr, "bad %d %d %d %d %g\n", step, x, p / X % Y,
                  p / (X * Y), r);
          exit(3);
        }
        int y = p / X % Y, z = p / (X * Y);
        if (x >= 99 && x <= 148 && (x - 99) % 4 < 2 && y < 24 && z < 24) {
          const int bin = (x - 99) / 4 * 144 + y / 2 * 12 + z / 2;
          auto &s = sums[step >= 3200][bin];
          auto &h = history[(step - 2200) / 80][bin];
          h[0] += a / U;
          h[1] += b / U;
          h[2] += c / U;
          h[3] += (r - 1) * 2 / (3 * U * U);
          s[0] += a / U;
          s[1] += b / U;
          s[2] += c / U;
          s[3] += (r - 1) * 2 / (3 * U * U);
        }
      }
    };
    for (int p : interior)
      collide(p, false);
    for (int p : edge)
      collide(p, true);
    f.swap(g);
  }
  file = fopen(argv[2], "wb");
  if (!file)
    return 4;
  for (auto &window : sums)
    for (auto &bin : window)
      for (double value : bin) {
        float average = value / (250 * 8);
        fwrite(&average, sizeof(float), 1, file);
      }
  for (auto &frame : history)
    for (auto &bin : frame)
      for (double value : bin) {
        float average = value / (20 * 8);
        fwrite(&average, sizeof(float), 1, file);
      }
  fclose(file);
}
