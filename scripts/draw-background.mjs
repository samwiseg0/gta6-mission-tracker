#!/usr/bin/env node
/**
 * Draw assets/background.svg, the dusk sky behind the page. No dependencies.
 *
 *   node scripts/draw-background.mjs [file]
 *
 * Every palm grows from numbers: a frond is a line that bends down under its own
 * weight, and carries thin leaflets on both sides. The same seed gives the same palm.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Return a random number function with a fixed seed (mulberry32). */
const dice = seed => () => {
  seed = seed + 0x6d2b79f5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const unit = ([x, y]) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
const rad = degrees => degrees * Math.PI / 180;

/** Collect closed shapes as one path with short relative numbers. */
function pen() {
  let d = "", at = [0, 0];
  const r = Math.round, num = (...v) => v.map((n, i) => (i && n >= 0 ? " " : "") + n).join("");
  return {
    /** A blade from `a` through `c1` to the point `tip`, and back through `c2` to `b`. */
    blade(a, c1, tip, c2, b) {
      // All blades turn the same way round. Blades that turn against each other would cut holes where they overlap.
      const turn = (tip[0] - a[0]) * (b[1] - a[1]) - (tip[1] - a[1]) * (b[0] - a[0]) < 0;
      const [A, C, T, D, B] = (turn ? [b, c2, tip, c1, a] : [a, c1, tip, c2, b]).map(q => q.map(r));
      d += `m${num(A[0] - at[0], A[1] - at[1])}q${num(C[0] - A[0], C[1] - A[1], T[0] - A[0], T[1] - A[1])}q${num(D[0] - T[0], D[1] - T[1], B[0] - T[0], B[1] - T[1])}z`;
      at = A;
    },
    /** A closed outline through `points`. */
    outline(points) {
      const area = points.reduce((sum, [x, y], i) => { const [u, v] = points[(i + 1) % points.length]; return sum + x * v - u * y; }, 0);
      const p = (area < 0 ? points.toReversed() : points).map(q => q.map(r));
      d += `m${num(p[0][0] - at[0], p[0][1] - at[1])}l${p.slice(1).map((q, i) => num(q[0] - p[i][0], q[1] - p[i][1])).join(" ")}z`;
      at = p[0];
    },
    path: () => d.replace(/^m/, "M"),
  };
}

/**
 * Draw one frond from the crown. `lean` is the start angle in degrees, 0 is up and 90 is right.
 * `weight` says how much the frond bends down, `leaf` is the longest leaflet.
 */
function frond(p, roll, { lean, length, weight, leaf, count, hang = 0.75, from = [0, 0] }) {
  const steps = 60, step = length / steps, spine = [[...from]], ways = [];
  let way = [Math.sin(rad(lean)), -Math.cos(rad(lean))];
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    way = unit([way[0], way[1] + weight * (0.25 + 1.5 * t) / steps]);
    ways.push(way);
    const [x, y] = spine.at(-1);
    spine.push([x + way[0] * step, y + way[1] * step]);
  }
  ways.push(way);
  const at = t => { const k = Math.min(steps, t * steps), i = Math.min(steps - 1, Math.floor(k)), f = k - i;
    return [spine[i][0] + (spine[i + 1][0] - spine[i][0]) * f, spine[i][1] + (spine[i + 1][1] - spine[i][1]) * f]; };
  const gap = length * 0.88 / count;
  for (const side of [-1, 1]) {
    let clump = 0, left = 0, size = 1, turn = 0;
    for (let i = 0; i < count; i++) {
      // Leaflets hang in small bunches. Between two bunches there is a ragged gap.
      if (left-- <= 0) { left = 1 + Math.floor(roll() * 4); turn = left / 2; clump = (roll() - 0.5) * 16; size = 0.74 + roll() * 0.38; if (roll() < 0.36) continue; }
      const t = 0.12 + 0.88 * (i + roll() * 0.4) / count;
      const [tx, ty] = ways[Math.min(steps, Math.round(t * steps))], open = rad(62 - 36 * t + clump + (left - turn) * 4);
      // Turn the leaflet away from the spine, then let it hang.
      const out = [tx * Math.cos(open) - side * ty * Math.sin(open), ty * Math.cos(open) + side * tx * Math.sin(open)];
      const pull = hang * (1 - 0.8 * Math.max(0, -ty)), dir = unit([out[0], out[1] + pull]), end = unit([dir[0] * 0.7, dir[1] + 0.6 * pull + 0.06]);
      if (t < 0.86 && dir[0] * tx + dir[1] * ty > 0.965) continue; // it would lie on the spine
      const long = leaf * (0.28 + 0.72 * Math.sin(Math.PI * Math.min(1, 0.14 + t * 0.78)) ** 0.9) * size * (0.85 + roll() * 0.25);
      const wide = Math.min(gap * 1.3, long * 0.14) * (0.65 + roll() * 0.6), base = at(t);
      const mid = [base[0] + dir[0] * long * 0.45, base[1] + dir[1] * long * 0.45];
      const tip = [mid[0] + end[0] * long * 0.55, mid[1] + end[1] * long * 0.55], fat = wide * (-dir[1] * tx + dir[0] * ty > 0 ? -0.5 : 0.5), across = [-dir[1] * fat, dir[0] * fat];
      p.blade([base[0] - tx * wide * 0.6, base[1] - ty * wide * 0.6], [mid[0] + across[0], mid[1] + across[1]], tip,
        [mid[0] - across[0], mid[1] - across[1]], [base[0] + tx * wide * 0.6, base[1] + ty * wide * 0.6]);
    }
  }
  const half = t => length * (0.0115 * (1 - t) + 0.002), line = Array.from({ length: 15 }, (_, i) => i / 14).map(t => [t, at(t), ways[Math.round(t * steps)]]);
  p.outline([...line.map(([t, [x, y], [dx, dy]]) => [x - dy * half(t), y + dx * half(t)]), ...line.reverse().map(([t, [x, y], [dx, dy]]) => [x + dy * half(t), y - dx * half(t)])]);
}

/** Draw a whole palm with its crown at 0,0. `bend` moves the foot of the trunk sideways, `thick` is the trunk at the top. */
function palm({ seed, fronds, size, leaf, count, height, bend, thick }) {
  const p = pen(), roll = dice(seed);
  for (const [lean, scale = 1, weight = 1.5] of fronds)
    frond(p, roll, { lean: lean + (roll() - 0.5) * 8, length: size * scale * (0.94 + roll() * 0.12), weight, leaf: leaf * (0.75 + 0.25 * scale), count,
      from: [(roll() - 0.5) * thick * 0.7, (roll() - 0.3) * thick * 0.9] });
  const sides = [[], []], rows = 44;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows, x = bend * t ** 1.7, half = thick / 2 * (1 + 0.28 * t) * (i < 3 ? 1.5 - i * 0.16 : 1);
    sides[0].push([x - half - roll() * thick * 0.025, t * height]); sides[1].push([x + half + roll() * thick * 0.025, t * height]);
  }
  p.outline([...sides[0], ...sides[1].reverse()]);
  // The heart of the crown, where the fronds come out of old, broken leaf bases.
  p.outline(Array.from({ length: 22 }, (_, i) => { const a = i / 22 * 2 * Math.PI, far = thick * (i % 2 ? 1.35 : 1.05) * (0.85 + roll() * 0.3); return [far * Math.sin(a), thick * 0.25 - far * 1.2 * Math.cos(a)]; }));
  return p.path();
}

const PALMS = {
  // Each frond is [angle from straight up, length, how much it bends].
  a: palm({ seed: 21, size: 900, leaf: 300, count: 27, height: 3300, bend: 280, thick: 84,
    fronds: [[-14, .76, .5], [14, .84, .6], [-38, .88, .9], [42, .78, 1], [-61, 1.06, 1.5], [64, 1, 1.6], [-88, .98, 1.8], [90, .98, 1.8], [-118, 1, 1.5], [122, .98, 1.4], [-150, .84, .9], [155, .74, .8]] }),
  b: palm({ seed: 5, size: 900, leaf: 290, count: 27, height: 2600, bend: -370, thick: 78,
    fronds: [[-20, .8, .7], [8, .74, .4], [36, .9, .9], [-50, .8, 1.3], [61, 1.06, 1.4], [-76, 1, 1.8], [84, 1.02, 1.8], [-102, .96, 1.6], [110, 1, 1.5], [-130, .84, 1.3], [140, .92, 1], [-158, .7, .8]] }),
  c: palm({ seed: 12, size: 860, leaf: 285, count: 21, height: 2300, bend: 210, thick: 74,
    fronds: [[-14, .78, .5], [20, .84, .7], [-46, .94, 1.3], [52, 1.02, 1.5], [-77, .98, 1.7], [82, .98, 1.8], [-110, .9, 1.5], [114, .88, 1.3], [-148, .74, 1], [150, .78, 1]] }),
};

/** Draw soft cloud streaks: long flat ovals that fade out at the edge, in loose groups that tilt a little. */
function clouds() {
  const roll = dice(44);
  // Each group is [x, y, half its width, half its height, color, strength, number of streaks].
  const groups = [[1150, 500, 380, 34, "k", .5, 10], [420, 585, 420, 26, "k", .5, 9], [1060, 640, 460, 36, "k", .75, 14], [980, 672, 420, 26, "o", .8, 12],
    [330, 720, 460, 26, "k", .6, 10], [620, 755, 560, 22, "g", .8, 10], [1240, 775, 400, 24, "k", .7, 12], [820, 830, 620, 20, "p", .7, 10], [1300, 850, 380, 18, "g", .7, 7], [240, 850, 360, 18, "k", .5, 7]];
  return groups.map(([x, y, w, h, color, strength, n]) => `<g fill="url(#${color})" transform="rotate(${(-1 - roll() * 2.5).toFixed(1)} ${x} ${y})">${Array.from({ length: n }, () =>
    `<ellipse cx="${Math.round(x + (roll() - .5) * 1.5 * w)}" cy="${Math.round(y + (roll() - .5) * 2 * h)}" rx="${Math.round(w * (.2 + roll() * .55))}" ry="${Math.round(3 + roll() * roll() * 17)}" opacity="${(strength * (.45 + roll() * .55)).toFixed(2)}"/>`).join("")}</g>`).join("");
}
const use = (id, x, y, size, flip = 1, tone = "far") => `<use href="#${id}" fill="url(#${tone})" transform="translate(${x} ${y})scale(${size * flip} ${size})"/>`;
const bird = (x, y, s) => `<path d="M${x} ${y}q${-7 * s} ${-9 * s} ${-19 * s} ${-7 * s}q${11 * s} ${2 * s} ${18 * s} ${12 * s}q${2 * s} ${2 * s} ${4 * s} 0q${8 * s} ${-12 * s} ${20 * s} ${-13 * s}q${-13 * s} ${-1 * s} ${-23 * s} ${8 * s}z"/>`;
const fade = (id, color) => `<radialGradient id="${id}"><stop stop-color="${color}"/><stop offset=".45" stop-color="${color}" stop-opacity=".55"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
const tone = (id, top, foot) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="-600" x2="0" y2="1700"><stop stop-color="${top}"/><stop offset="1" stop-color="${foot}"/></linearGradient>`;

// The sky stretches to any screen. The palms keep their shape and hold on to the left and right edge.
// A tall screen gets its own set, smaller and a little lighter, because its text lies over the palms. The brightest sky still gives white text 4.5:1.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"><style>.tall{display:none}@media(max-aspect-ratio:1/1){.tall{display:inline}.wide{display:none}}</style>
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#3a2a78"/><stop offset=".22" stop-color="#4f2c7c"/><stop offset=".45" stop-color="#6d2f79"/><stop offset=".64" stop-color="#8a356f"/><stop offset=".8" stop-color="#9f4058"/><stop offset=".92" stop-color="#a14a3c"/><stop offset="1" stop-color="#96492f"/></linearGradient>
${fade("v", "#2a1f66")}${fade("t", "#33508a")}${fade("m", "#8d2f78")}${fade("k", "#5f2a66")}${fade("p", "#a63f63")}${fade("o", "#a84c3c")}${fade("g", "#a35328")}${tone("near", "#1f0f2c", "#3a1a40")}${tone("soft", "#26133a", "#44204a")}${tone("far", "#3b2060", "#4c2556")}
${Object.entries(PALMS).map(([id, d]) => `<path id="${id}" d="${d}"/>`).join("\n")}</defs>
<svg width="100%" height="100%" viewBox="0 0 1600 900" preserveAspectRatio="none"><path fill="url(#sky)" d="M0 0h1600v900H0z"/><ellipse cx="150" cy="0" rx="700" ry="330" fill="url(#v)"/><ellipse cx="1560" cy="60" rx="640" ry="380" fill="url(#t)" opacity=".8"/><ellipse cx="160" cy="520" rx="640" ry="250" fill="url(#m)" opacity=".8"/>${clouds()}</svg>
<svg class="wide" width="100%" height="100%" viewBox="0 0 900 900" preserveAspectRatio="xMinYMax meet">${use("c", 92, 640, .125)}${use("c", 300, 520, .24, -1)}${use("b", 30, 235, .5, 1, "near")}</svg>
<svg class="wide" width="100%" height="100%" viewBox="0 0 900 900" preserveAspectRatio="xMaxYMax meet">${use("c", 640, 660, .15)}${use("a", 768, 250, .46, 1, "near")}<g fill="#3a1a48">${bird(300, 610, .9)}${bird(338, 590, .6)}${bird(352, 628, .75)}</g></svg>
<svg class="tall" width="100%" height="100%" viewBox="0 0 450 900" preserveAspectRatio="xMinYMax meet">${use("c", 88, 655, .12)}${use("b", 6, 330, .25, 1, "soft")}</svg>
<svg class="tall" width="100%" height="100%" viewBox="0 0 450 900" preserveAspectRatio="xMaxYMax meet">${use("c", 352, 690, .1)}${use("a", 396, 135, .25, 1, "soft")}<g fill="#3a1a48">${bird(215, 640, .5)}${bird(236, 628, .35)}</g></svg></svg>
`;
const file = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../assets/background.svg");
writeFileSync(file, svg);
console.log(`${file}: ${Math.round(svg.length / 1024)} KB`);
