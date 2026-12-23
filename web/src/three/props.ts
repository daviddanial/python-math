import { once, stuff, type Mold, type P3, type Stuff } from './kit';

/**
 * The things in the shops (three/shops.ts sets them out), made with the tools of three/kit.ts. All stand on y = 0 with their
 * front to +z, in metres; clothes on hangers hang from y = 0. No brands, names or prices on anything: labels are plain.
 */

export const CHROME = stuff('#cfd3d6', 0.93), GOLD = stuff('#e8c891', 0.88), BLACK = stuff('#17181a', 0.32), PLATE = stuff('#f3f2ee', 0.3), PAPER = stuff('#ece9e2'), SHELL = stuff('#e9e4da', 0.42);
export const STEEL = stuff('#a3a8ac', 0.62), WHITE = stuff('#f1f0ec', 0.24), OAK = stuff('#c9a77c', 0.16), WALNUT = stuff('#6a4a31', 0.22), COAL = stuff('#26272a', 0.2), STONE = stuff('#e8e5df', 0.42);
export const LIGHT = stuff('#fff0da', 0, { glow: 1.25 }), SCREEN = stuff('#31506e', 0.5, { glow: 0.55 }), MIRROR = stuff('#dfe5e8', 0.97);
/** The colour of the copy, as cloth, as leather or lacquer, as glass. */
export const CLOTH = stuff('#ffffff', 0.05, { tint: 1 }), HIDE = stuff('#ffffff', 0.32, { tint: 1 }), LACQUER = stuff('#ffffff', 0.4, { tint: 1 }), CLOTH2 = stuff('#ffffff', 0.05, { tint: 2 }), LACQUER2 = stuff('#ffffff', 0.4, { tint: 2 });

const foot = (m: Mold, r: number, top: number, of: Stuff = CHROME) => m.use(of).turn([[0, 0], [r, 0], [r, 0.018], [r * 0.86, 0.036], [r * 0.3, 0.058], [0.042, 0.085], [0.036, top - 0.03], [0.1, top - 0.01], [0.1, top], [0, top]], 20);

// ---------- hair and nails
export const barberChair = once((m) => {
  foot(m, 0.34, 0.42);
  m.use(HIDE).box(0, 0.42, 0.03, 0.56, 0.15, 0.55, 0.055);
  m.at([0, 0.55, -0.24], [-0.2, 0, 0], () => {
    m.box(0, 0, -0.04, 0.52, 0.6, 0.12, 0.05).box(0, 0.68, -0.04, 0.3, 0.16, 0.1, 0.045);
    m.use(CHROME); for (const x of [-0.07, 0.07]) m.tube([[x, 0.56, -0.05], [x, 0.7, -0.05]], 0.011);
  });
  for (const x of [-0.325, 0.325]) {
    m.use(CHROME).tube([[x, 0.47, -0.2], [x, 0.7, -0.22], [x, 0.742, -0.17], [x, 0.742, 0.19], [x, 0.7, 0.245], [x, 0.47, 0.235]], 0.017, 8);
    m.use(HIDE).box(x, 0.748, 0, 0.085, 0.05, 0.4, 0.024);
    m.use(CHROME).tube([[x * 0.58, 0.46, 0.27], [x * 0.58, 0.22, 0.47], [x * 0.58, 0.17, 0.55]], 0.013);
  }
  m.at([0, 0.165, 0.56], [0.45, 0, 0], () => { m.use(CHROME).box(0, 0, 0, 0.46, 0.022, 0.2, 0.01).use(BLACK).box(0, 0.022, 0, 0.4, 0.006, 0.15); });
});
export const salonChair = once((m) => {
  foot(m, 0.3, 0.43, GOLD);
  m.use(HIDE).turn([[0, 0.43], [0.24, 0.43], [0.285, 0.455], [0.295, 0.5], [0.27, 0.545], [0.16, 0.56], [0, 0.563]], 22);
  m.bow(0.235, 0.32, Math.PI * 1.06, Math.PI * 1.94, 0.5, 0.86, 14);
});
export const stool = once((m) => { foot(m, 0.2, 0.44); m.use(HIDE).turn([[0, 0.44], [0.15, 0.44], [0.178, 0.46], [0.178, 0.495], [0.15, 0.52], [0, 0.522]], 18); });
export const hoodDryer = once((m) => {
  m.use(CHROME).turn([[0, 0], [0.23, 0], [0.23, 0.02], [0.05, 0.045], [0.018, 0.07], [0.018, 1.5], [0, 1.5]], 14, 0, -0.34);
  m.use(LACQUER).box(0, 1.36, -0.27, 0.11, 0.2, 0.2, 0.04);
  m.at([0, 1.24, 0], [0.16, 0, 0], () => { m.turn([[0.185, 0], [0.212, 0.03], [0.216, 0.12], [0.185, 0.23], [0.115, 0.31], [0, 0.338]], 20); m.use(COAL).turn([[0.185, 0], [0.198, 0.06], [0.16, 0.22], [0, 0.3]], 20); });
});
export const washPlace = once((m) => {   // a basin with its chair; the wall is behind it
  m.use(PLATE).box(0, 0, -0.44, 0.52, 0.84, 0.3, 0.03);
  m.at([0, 0.88, -0.34], [0.2, 0, 0], () => { m.use(BLACK).turn([[0, -0.1], [0.12, -0.1], [0.2, -0.03], [0.245, 0.07], [0.228, 0.078], [0.18, 0.0], [0.1, -0.065], [0, -0.07]], 20); });
  m.use(CHROME).tube([[0, 0.84, -0.54], [0, 1.08, -0.54], [0, 1.1, -0.5], [0, 1.05, -0.42]], 0.013, 8);
  m.use(HIDE).box(0, 0.3, 0.3, 0.54, 0.15, 0.56, 0.06);
  m.at([0, 0.42, 0.06], [-0.42, 0, 0], () => { m.box(0, 0, -0.05, 0.52, 0.52, 0.12, 0.05); });
  for (const x of [-0.32, 0.32]) m.box(x, 0.34, 0.24, 0.1, 0.26, 0.62, 0.045);
  m.use(COAL).box(0, 0, 0.28, 0.44, 0.3, 0.4, 0.02);
});
export const trolley = once((m) => {
  m.use(BLACK); for (const y of [0.16, 0.46, 0.76]) m.box(0, y, 0, 0.36, 0.045, 0.28, 0.015);
  m.use(CHROME); for (const x of [-0.165, 0.165]) for (const z of [-0.125, 0.125]) m.tube([[x, 0.05, z], [x, 0.82, z]], 0.009);
  m.use(COAL); for (const x of [-0.165, 0.165]) for (const z of [-0.125, 0.125]) m.box(x, 0, z, 0.03, 0.055, 0.05, 0.012);
  m.use(LACQUER); for (let k = 0; k < 6; k++) m.at([-0.12 + (k % 3) * 0.115, 0.825 + (k > 2 ? 0 : 0), -0.06 + (k > 2 ? 0.1 : 0)], [0, 0, Math.PI / 2], () => { m.turn([[0, -0.035], [0.018, -0.035], [0.018, 0.035], [0, 0.035]], 8); });
  m.use(LACQUER2); for (let k = 0; k < 3; k++) m.turn([[0, 0.505], [0.028, 0.505], [0.028, 0.62], [0.012, 0.64], [0.012, 0.665], [0, 0.665]], 9, -0.11 + k * 0.11);
});
export const barberPole = once((m) => {   // the old sign of the trade: red, white, blue
  m.use(CHROME).turn([[0, 0], [0.075, 0], [0.085, 0.03], [0.06, 0.07]], 16).turn([[0.06, 0.6], [0.085, 0.64], [0.075, 0.67], [0.03, 0.7], [0, 0.72]], 16);
  const white = stuff('#f5f4f0', 0.45, { glow: 0.3 }), red = stuff('#c2272d', 0.45, { glow: 0.25 }), blue = stuff('#24459a', 0.45, { glow: 0.25 }), n = 24, rows = 24;
  m.skin(Array.from({ length: rows + 1 }, (_, r) => Array.from({ length: n }, (_, c): P3 => { const t = (c / n) * Math.PI * 2; return [Math.cos(t) * 0.058, 0.07 + (0.53 * r) / rows, Math.sin(t) * 0.058]; })), true, (r, c) => [red, red, red, white, white, white, blue, blue, blue, white, white, white][(c + r) % 12]);
});
export const nailTable = once((m) => {
  m.use(PLATE).box(0, 0.72, 0, 1.05, 0.04, 0.46, 0.012); m.use(PLATE).box(-0.36, 0, 0, 0.3, 0.72, 0.42, 0.01).box(0.49, 0, 0, 0.04, 0.72, 0.42, 0.01);
  m.use(GOLD); for (const y of [0.2, 0.4, 0.6]) m.box(-0.36, y, -0.215, 0.1, 0.012, 0.015);
  m.use(CLOTH).box(0, 0.76, 0.12, 0.3, 0.06, 0.12, 0.03);   // the cushion for the hand
  m.use(PLATE).box(0.3, 0.76, -0.02, 0.2, 0.1, 0.22, 0.04); m.use(stuff('#8f7bff', 0, { glow: 0.9 })).box(0.3, 0.775, 0.092, 0.14, 0.05, 0.004);   // the lamp that dries the varnish
  m.use(CHROME).tube([[-0.42, 0.76, -0.12], [-0.42, 1.06, -0.12], [-0.36, 1.18, -0.08], [-0.2, 1.2, 0]], 0.01); m.at([-0.13, 1.18, 0.02], [0, 0, 0.12], () => { m.use(PLATE).box(0, 0, 0, 0.3, 0.02, 0.05, 0.01).use(LIGHT).box(0, -0.004, 0, 0.27, 0.004, 0.035); });
});
export const footChair = once((m) => {   // a deep chair with a basin for the feet
  m.use(HIDE).box(0, 0.28, -0.08, 0.6, 0.2, 0.6, 0.07); m.at([0, 0.44, -0.36], [-0.16, 0, 0], () => { m.box(0, 0, 0, 0.62, 0.78, 0.18, 0.08); });
  for (const x of [-0.37, 0.37]) m.box(x, 0.12, -0.06, 0.15, 0.58, 0.66, 0.06);
  m.use(PLATE).box(0, 0, -0.1, 0.7, 0.28, 0.62, 0.03);
  m.at([0, 0, 0.5], [0, 0, 0], () => { m.use(PLATE).turn([[0, 0], [0.25, 0], [0.3, 0.1], [0.31, 0.27], [0.285, 0.275], [0.27, 0.12], [0.2, 0.08], [0, 0.075]], 20); m.use(stuff('#8fc4cf', 0.7)).turn([[0.277, 0.19], [0, 0.19]], 20); });
});
export const polish = once((m) => { m.use(LACQUER).turn([[0, 0], [0.014, 0], [0.0155, 0.004], [0.0155, 0.03], [0.007, 0.036]], 6).use(LACQUER2).turn([[0.0075, 0.034], [0.0065, 0.072], [0, 0.073]], 6); });

const HEAD = stuff('#d9c2a8', 0.3);
/** Hair on a stand: an open curtain round the back of a head, its strands drawn by a fine wave. */
const wig = (long: number, wave: number, wide: number) => once((m) => {
  m.use(HEAD).sew([[0, 0.055, 0.06], [0.06, 0.045, 0.05], [0.1, 0.05, 0.062, 0, 0.004], [0.15, 0.068, 0.086, 0, 0.008], [0.21, 0.076, 0.097], [0.27, 0.062, 0.08], [0.3, 0.03, 0.04]], 12);
  const rows: [number, number, number, number, number][] = [[0.322, 0.004, 0.004, -0.06, 0], [0.314, 0.05, 0.06, -0.06, 0], [0.28, 0.086, 0.106, -0.06, 0], [0.24, 0.098, 0.116, 0.35, -0.004], [0.18, 0.103, 0.116, 0.72, -0.01], [0.1, 0.104, 0.108, 0.84, -0.018]];
  for (let k = 1; k <= 4; k++) { const t = k / 4; rows.push([0.1 - long * t, 0.104 + wide * Math.sin(t * 2.4), 0.1 - 0.03 * t, 0.86 + 0.25 * t, -0.024 - 0.01 * t]); }
  const n = 25;
  m.use(stuff('#ffffff', 0.27, { tint: 1 })).skin(rows.reverse().map(([y, w, d, open, z], r) => Array.from({ length: n }, (_, c): P3 => {
    const t = Math.PI / 2 - open - (c / (n - 1)) * (Math.PI * 2 - open * 2), k = 1 + 0.03 * Math.cos(c * 2.6) + wave * Math.sin(r * 1.9 + c * 0.9);
    return [Math.cos(t) * w * k, y, Math.sin(t) * d * k + z];
  }).reverse()), false);
});
export const WIGS = [wig(0.3, 0.0, 0.012), wig(0.22, 0.06, 0.03), wig(0.08, 0.0, 0.0), wig(0.36, 0.035, 0.02)];

// ---------- bottles, jars, boxes: first colour = the bottle, second = its cap or label
const LABEL = stuff('#efece4', 0.2);
export const BOTTLES = [
  once((m) => { m.use(LACQUER).turn([[0, 0], [0.031, 0], [0.034, 0.006], [0.034, 0.125], [0.025, 0.145], [0.012, 0.152]], 9).use(LABEL).turn([[0.0346, 0.035], [0.0346, 0.1]], 9).use(LACQUER2).turn([[0.015, 0.15], [0.015, 0.182], [0, 0.183]], 7); }),
  once((m) => { m.use(LACQUER).turn([[0, 0], [0.034, 0], [0.037, 0.006], [0.037, 0.15], [0.028, 0.166], [0.012, 0.17]], 9).use(LACQUER2).turn([[0.0375, 0.045], [0.0375, 0.12]], 9).use(BLACK).turn([[0.011, 0.168], [0.011, 0.195], [0, 0.196]], 6).tube([[0, 0.19, 0], [0, 0.215, 0], [0, 0.216, 0.035]], 0.006, 5); }),
  once((m) => { m.use(LACQUER).turn([[0, 0], [0.025, 0], [0.027, 0.005], [0.027, 0.165], [0.016, 0.18]], 8).use(LACQUER2).turn([[0.02, 0.178], [0.02, 0.215], [0, 0.217]], 8); }),
  once((m) => { m.use(LACQUER).turn([[0, 0], [0.044, 0], [0.046, 0.005], [0.046, 0.055]], 10).use(LACQUER2).turn([[0.048, 0.053], [0.048, 0.078], [0, 0.079]], 10); }),
  once((m) => { m.use(CLOTH).box(0, 0, 0, 0.075, 0.15, 0.045).use(CLOTH2).box(0, 0.045, 0.0232, 0.055, 0.06, 0.001); }),
];
/** The same for full shelves: hardly any corners, since nobody looks at one of a hundred. */
export const FLASKS = [
  once((m) => { m.use(LACQUER).turn([[0.033, 0], [0.033, 0.12], [0.012, 0.15]], 6).use(LACQUER2).turn([[0.0155, 0.148], [0.0155, 0.184], [0, 0.185]], 5); }),
  once((m) => { m.use(LACQUER).turn([[0.036, 0], [0.036, 0.15], [0.014, 0.17]], 6).use(LACQUER2).turn([[0.0365, 0.045], [0.0365, 0.12]], 6).use(BLACK).box(0, 0.168, 0.008, 0.012, 0.04, 0.03); }),
  once((m) => { m.use(LACQUER).turn([[0.026, 0], [0.026, 0.165], [0.016, 0.18]], 6).use(LACQUER2).turn([[0.021, 0.178], [0.021, 0.216], [0, 0.217]], 5); }),
  once((m) => { m.use(LACQUER).turn([[0.045, 0], [0.045, 0.055]], 8).use(LACQUER2).turn([[0.047, 0.053], [0.047, 0.078], [0, 0.079]], 8); }),
];
export const perfume = once((m) => { m.use(stuff('#ffffff', 0.62, { tint: 1 })).box(0, 0, 0, 0.055, 0.07, 0.03, 0.008).use(GOLD).turn([[0.012, 0.07], [0.012, 0.1], [0, 0.101]], 8); });

// ---------- clothes. On a rail along x their fronts look sideways, their sleeves at the visitor
const hung = (long: number, deep: number, sleeve: number, more?: (m: Mold) => void) => once((m) => {
  m.use(STEEL).tube([[0, 0.004, 0.014], [0, 0.016, 0], [0, 0.004, -0.012], [0, -0.05, 0]], 0.003, 4);
  m.use(CLOTH).sew([[-long, 0.03, deep * 0.97], [-long * 0.66, 0.036, deep * 0.9], [-long * 0.4, 0.034, deep * 0.9], [-0.22, 0.034, deep], [-0.14, 0.03, deep * 0.93], [-0.088, 0.022, deep * 0.5], [-0.05, 0.016, 0.05]], 9);
  if (sleeve) m.tube([[0, -0.125, deep * 0.84], [0.004, -0.26, deep * 1.05], [0.002, -sleeve * 0.68, deep * 1.08], [-0.002, -sleeve, deep * 1.0]], [0.036, 0.043, 0.036, 0.029], 7, true);
  more?.(m);
});
/** The same with a third of the corners, for halls with hundreds of them. */
const plainHung = (long: number, deep: number, sleeve: number) => once((m) => {
  m.use(STEEL).tube([[0, 0.012, 0], [0, -0.05, 0]], 0.003, 3);
  m.use(CLOTH).sew([[-long, 0.032, deep * 0.97], [-long * 0.45, 0.035, deep * 0.9], [-0.2, 0.034, deep], [-0.13, 0.028, deep * 0.9], [-0.05, 0.016, 0.06]], 6);
  if (sleeve) m.tube([[0, -0.125, deep * 0.86], [0.003, -sleeve * 0.5, deep * 1.07], [-0.002, -sleeve, deep * 1.0]], [0.038, 0.041, 0.03], 5);
});
export const jacket = hung(0.78, 0.23, 0.68, (m) => { m.use(CLOTH2).box(0, -0.075, 0.03, 0.036, 0.05, 0.07, 0.012); }), shirt = hung(0.74, 0.215, 0.34, (m) => { m.use(CLOTH2).box(0, -0.085, 0.02, 0.034, 0.045, 0.07, 0.012); });
export const robe = hung(1.12, 0.22, 0.56), top = hung(0.6, 0.18, 0);
export const PLAIN = new Map<unknown, () => Mold>([[jacket, plainHung(0.78, 0.23, 0.68)], [shirt, plainHung(0.74, 0.215, 0.34)], [robe, plainHung(1.12, 0.22, 0.56)], [top, plainHung(0.6, 0.18, 0)]]);
export const trousers = once((m) => { m.use(STEEL).tube([[0, 0.004, 0.014], [0, 0.016, 0], [0, 0.004, -0.012], [0, -0.08, 0]], 0.003, 4); m.use(CLOTH).sew([[-0.66, 0.022, 0.125], [-0.4, 0.024, 0.135], [-0.12, 0.022, 0.155], [-0.085, 0.012, 0.155]], 8); });
export const folded = once((m) => { m.use(CLOTH).box(0, 0, 0, 0.27, 0.036, 0.31, 0.017); });
export const shoe = once((m) => {   // toe to +z
  const cut = (w: number, d: number, y0: number, y1: number, z: number): number[][] => [[y0, w, d, 0, z], [y1, w, d, 0, z]];
  m.use(LACQUER2).sew(cut(0.047, 0.15, 0, 0.02, 0.005), 14);
  m.use(HIDE).skin(([[-0.142, 0.016, 0.05], [-0.13, 0.032, 0.083], [-0.07, 0.036, 0.088], [-0.01, 0.038, 0.082], [0.05, 0.044, 0.062], [0.1, 0.043, 0.05], [0.138, 0.028, 0.038], [0.152, 0.004, 0.028]] as P3[]).map(([z, w, h]) => Array.from({ length: 9 }, (_, k): P3 => { const t = (k / 8) * Math.PI; return [-Math.cos(t) * w, 0.018 + Math.sin(t) ** 0.7 * (h - 0.018), z]; }).reverse()), false);
  m.use(COAL).at([0, 0.084, -0.075], [-0.05, 0, 0], () => { m.sew([[0, 0.022, 0.05], [0.006, 0.02, 0.047]], 10); });
});
export const bag = once((m) => {
  m.use(HIDE).sew([[0, 0.14, 0.055], [0.02, 0.15, 0.062], [0.14, 0.135, 0.05], [0.2, 0.12, 0.034], [0.205, 0.115, 0.03]], 16);
  m.use(HIDE).tube([[-0.07, 0.19, 0], [-0.075, 0.27, 0], [-0.045, 0.325, 0], [0, 0.34, 0], [0.045, 0.325, 0], [0.075, 0.27, 0], [0.07, 0.19, 0]], 0.0065, 6);
  m.use(GOLD).box(0, 0.125, 0.05, 0.035, 0.022, 0.012, 0.004);
});

export const cap = once((m) => {   // peak to +z
  m.use(CLOTH).sew([[0, 0.083, 0.098], [0.035, 0.084, 0.099], [0.075, 0.07, 0.083], [0.1, 0.045, 0.054], [0.113, 0.012, 0.014]], 14, true);
  m.use(CLOTH2).skin([[-0.074, 0.004, 0.062], [-0.05, 0.012, 0.085], [0, 0.018, 0.098], [0.05, 0.012, 0.085], [0.074, 0.004, 0.062]].map(([x, y, z]): P3[] => [[x, y, z], [x * 0.98, y + 0.002, z + (0.075 - Math.abs(x) * 0.62) * 0.6], [x * 0.9, y - 0.008, z + 0.075 - Math.abs(x) * 0.62]]), false);
  m.use(CLOTH2).turn([[0.009, 0.112], [0.006, 0.12], [0, 0.121]], 6);
});
/** Hair in a clear packet with a card at its head, hung from y = 0: how it is sold by the metre. */
export const hairPacket = once((m) => {
  m.use(stuff('#efe9ee', 0.45)).box(0, -0.085, 0, 0.105, 0.075, 0.004).use(CLOTH2).box(0, -0.074, 0.0026, 0.085, 0.03, 0.001);
  m.use(stuff('#ffffff', 0.4, { tint: 1 })).skin([[-0.62, 0.006, 0.004], [-0.5, 0.032, 0.009], [-0.3, 0.041, 0.013], [-0.13, 0.043, 0.014], [-0.085, 0.034, 0.01]].map(([y, w, d]) => Array.from({ length: 10 }, (_, k): P3 => { const t = (k / 10) * Math.PI * 2; return [Math.cos(t) * w * (k % 2 ? 0.93 : 1), y, Math.sin(t) * d * (k % 2 ? 0.7 : 1)]; })));
});
export const giftBox = once((m) => { m.use(LACQUER).box(0, 0, 0, 0.26, 0.2, 0.1, 0.006); m.use(CLOTH2).box(0, 0, 0, 0.264, 0.2015, 0.028).box(-0.05, 0, 0, 0.028, 0.2015, 0.104); m.use(LACQUER2).at([-0.05, 0.205, 0], [0, 0, 0], () => { for (const s of [-1, 1]) m.tube(Array.from({ length: 9 }, (_, i): P3 => { const t = (i / 8) * Math.PI * 2; return [s * (0.028 - 0.028 * Math.cos(t)), 0.012 + 0.02 * Math.sin(t) * 0.8, 0.012 * Math.sin(t)]; }), 0.006, 4); }); });
export const stiletto = once((m) => {   // toe to +z
  m.use(HIDE).skin(([[-0.105, 0.012, 0.085, 0.105], [-0.09, 0.026, 0.078, 0.128], [-0.04, 0.024, 0.056, 0.085], [0.02, 0.032, 0.014, 0.034], [0.07, 0.034, 0.004, 0.036], [0.115, 0.016, 0.003, 0.022], [0.128, 0.002, 0.004, 0.012]]).map(([z, w, y0, y1]) => Array.from({ length: 9 }, (_, k): P3 => { const t = (k / 8) * Math.PI; return [-Math.cos(t) * w, y0 + Math.sin(t) ** 0.7 * (y1 - y0), z]; }).reverse()), false);
  m.use(COAL).skin(([[-0.1, 0.012, 0.083], [-0.04, 0.022, 0.054], [0.02, 0.03, 0.012], [0.07, 0.032, 0.002], [0.12, 0.012, 0.001]]).map(([z, w, y]): P3[] => [[-w, y, z], [0, y - 0.001, z], [w, y, z]]), false).turn([[0, 0], [0.006, 0], [0.008, 0.04], [0.013, 0.084]], 7, 0, -0.09);
});
export const jeans = once((m) => { m.use(CLOTH).box(0, 0, 0, 0.3, 0.05, 0.3, 0.022); m.use(CLOTH2).box(0.07, 0.049, 0.06, 0.07, 0.0025, 0.05); });

// ---------- people of plastic: first colour = what they wear above, second = below
const person = (man: boolean, dress: 'suit' | 'shirt' | 'long') => once((m) => {
  const k = man ? 1 : 0.955, sh = man ? 0.182 : 0.158, waist = man ? 0.138 : 0.112, hip = man ? 0.158 : 0.165, y = (v: number) => v * k + 0.03, c = dress === 'suit' ? 0.022 : 0.012, long = dress === 'long';
  const leg = (x: number, wide: number, of: Stuff, low: number, high: number) => m.use(of).sew([[low, wide * 0.52, wide * 0.6, x * 1.12], [y(0.27), wide * 0.6, wide * 0.7, x * 1.1, -0.01], [y(0.48), wide * 0.66, wide * 0.72, x * 1.06], ...(high > y(0.7) ? [[y(0.72), wide * 0.9, wide * 0.96, x, 0.004], [high, wide * 0.92, wide * 1.02, x * 0.94]] : [])], 14);
  // the body under the clothes, ring by ring: height, half width, half depth, x, z
  const body = [...(long ? [[y(0.5), 0.2, 0.15], [y(0.75), 0.192, 0.146]] : [[y(dress === 'suit' ? 0.78 : 0.85), hip + c + 0.02, 0.138], [y(0.92), hip + c + 0.012, 0.132]]), [y(1.08), waist + c, 0.1 + c, 0, 0], [y(1.2), (waist + sh) / 2 + c, 0.112 + c, 0, 0.004],
    [y(1.32), sh + c - 0.004, 0.122 + c * 0.6, 0, man ? 0.004 : 0.012], [y(1.41), sh + c - 0.008, 0.1 + c * 0.5, 0, 0], [y(1.455), sh * 0.86, 0.086, 0, -0.005], [y(1.49), sh * 0.55, 0.074, 0, -0.01], [y(1.515), 0.068, 0.066, 0, -0.012]];
  /** A strip lying on the chest: [height, from x, to x], lifted off it by `up`. */
  const strip = (rows: number[][], up: number) => m.skin(rows.map(([h, a, b]) => Array.from({ length: 5 }, (_, i): P3 => {
    const x = a + ((b - a) * i) / 4, j = Math.max(1, body.findIndex((r) => r[0] >= y(h))), p = body[j - 1], q = body[j], t = (y(h) - p[0]) / (q[0] - p[0]), w = p[1] + (q[1] - p[1]) * t, d = p[2] + (q[2] - p[2]) * t, z = (p[4] ?? 0) + ((q[4] ?? 0) - (p[4] ?? 0)) * t;
    return [x, y(h), z + d * Math.sqrt(Math.max(0, 1 - (x / w) ** 2)) + up];
  }).reverse()), false);
  m.use(CHROME).turn([[0, 0], [0.19, 0], [0.19, 0.012], [0, 0.02]], 22).tube([[0, 0.01, -0.1], [0, 0.5, -0.08]], 0.009);
  m.use(SHELL).sew([[y(1.49), 0.06, 0.062, 0, -0.012], [y(1.56), 0.05, 0.056, 0, 0], [y(1.6), 0.056, 0.07, 0, 0.012], [y(1.65), 0.07, 0.09, 0, 0.016], [y(1.72), 0.077, 0.099, 0, 0.01], [y(1.78), 0.068, 0.088, 0, 0.004], [y(1.82), 0.036, 0.05]], 16);
  for (const s of [-1, 1]) {
    leg(s * 0.083, man ? 0.09 : long ? 0.066 : 0.08, long ? SHELL : CLOTH2, y(0.06), y(long ? 0.6 : 0.9));
    m.use(SHELL).box(s * 0.095, 0.02, 0.05, 0.078, 0.07, 0.24, 0.026);
    const a: P3[] = [[s * (sh - 0.05), y(1.425), -0.006], [s * (sh + 0.008), y(1.405), -0.01], [s * (sh + 0.042), y(1.28), -0.02], [s * (sh + 0.058), y(1.13), -0.012], [s * (sh + 0.052), y(0.98), 0.03], [s * (sh + 0.044), y(0.88), 0.06]];
    m.use(SHELL).tube(a.slice(1), [0.04, 0.04, 0.035, 0.028, 0.022], 9).sew([[y(0.76), 0.012, 0.02, s * (sh + 0.036), 0.09], [y(0.8), 0.016, 0.036, s * (sh + 0.04), 0.082], [y(0.88), 0.018, 0.028, s * (sh + 0.045), 0.062]], 8);
    m.use(CLOTH).tube(dress === 'shirt' && man ? a.slice(0, 4) : a.slice(0, 5).concat([[s * (sh + 0.047), y(0.915), 0.05]]), dress === 'shirt' && man ? [0.045, 0.062, 0.059, 0.055] : [0.045, 0.064, 0.057, 0.05, 0.044, 0.042], 12);
  }
  m.use(CLOTH).sew(body, 22);
  if (dress === 'suit') {   // shirt, tie and lapels
    m.use(stuff('#f2f1ee')); strip([[1.24, -0.004, 0.004], [1.32, -0.036, 0.036], [1.41, -0.06, 0.06], [1.46, -0.066, 0.066], [1.505, -0.056, 0.056]], 0.003);
    m.use(COAL); strip([[1.25, -0.006, 0.006], [1.29, -0.021, 0.021], [1.41, -0.015, 0.015], [1.485, -0.011, 0.011], [1.505, -0.016, 0.016]], 0.007);
    m.use(CLOTH); for (const s of [-1, 1]) strip([[1.235, s * 0.002, s * 0.008], [1.32, s * 0.034, s * 0.074], [1.405, s * 0.058, s * 0.108], [1.43, s * 0.061, s * 0.098], [1.5, s * 0.053, s * 0.07]], 0.01);
    m.use(COAL); for (const h of [1.13, 1.2]) m.box(0.012, y(h), body[2][2] + 0.012, 0.016, 0.016, 0.008, 0.003);
  } else m.use(CLOTH2).tube(Array.from({ length: 17 }, (_, i): P3 => { const t = (i / 16) * Math.PI * 2; return [Math.cos(t) * 0.068, y(1.515) - Math.sin(t) * 0.012, Math.sin(t) * 0.066 - 0.012]; }), 0.007, 5);
});
export const MEN = [person(true, 'suit'), person(true, 'shirt')], WOMEN = [person(false, 'shirt'), person(false, 'long')];
/** A shape for the top of a shelf, in a pyjama top. */
export const torso = once((m) => {
  m.use(CHROME).turn([[0, 0], [0.09, 0], [0.09, 0.01], [0.012, 0.02], [0.012, 0.1]], 14);
  m.use(CLOTH).sew([[0.09, 0.135, 0.095], [0.17, 0.128, 0.09], [0.27, 0.108, 0.082], [0.4, 0.132, 0.108, 0, 0.012], [0.5, 0.142, 0.094], [0.56, 0.1, 0.07], [0.585, 0.055, 0.05]], 16).use(SHELL).sew([[0.58, 0.05, 0.048], [0.65, 0.042, 0.045], [0.655, 0.03, 0.03]], 12);
});
export const jewels = once((m) => { m.use(stuff('#1c1a1d', 0.12)).sew([[0, 0.07, 0.05], [0.02, 0.075, 0.05], [0.12, 0.085, 0.04], [0.17, 0.05, 0.035], [0.24, 0.03, 0.03], [0.25, 0.02, 0.02]], 12); m.use(GOLD).tube(Array.from({ length: 11 }, (_, i): P3 => { const t = Math.PI * (0.06 + (i / 10) * 0.88); return [Math.cos(t) * 0.052, 0.175 - Math.sin(t) * 0.075, 0.034 + Math.sin(t) * 0.012]; }), 0.0045, 5); });

// ---------- to sit and to eat
const cushion = (m: Mold, x: number, y: number, z: number, w: number, h: number, d: number) => m.box(x, y, z, w, h, d, Math.min(0.06, h * 0.42));
export const sofa = (seats: number) => { const w = seats * 0.66; return once((m) => {
  m.use(CLOTH).box(0, 0.12, 0, w + 0.32, 0.2, 0.82, 0.03);
  for (const s of [-1, 1]) cushion(m, s * (w / 2 + 0.08), 0.14, 0.02, 0.17, 0.46, 0.84);
  m.box(0, 0.2, -0.34, w + 0.2, 0.56, 0.17, 0.06);
  for (let k = 0; k < seats; k++) { const x = -w / 2 + 0.33 + k * 0.66; cushion(m, x, 0.31, 0.06, 0.65, 0.15, 0.66); m.at([x, 0.44, -0.2], [-0.2, 0, 0], () => { cushion(m, 0, 0, 0, 0.62, 0.38, 0.15); }); }
  m.use(CLOTH2); for (const s of [-1, 1]) m.at([s * (w / 2 - 0.16), 0.47, -0.04], [-0.32, s * -0.3, 0], () => { m.box(0, 0, 0, 0.38, 0.36, 0.11, 0.05); });
  m.use(WALNUT); for (const x of [-w / 2, w / 2]) for (const z of [-0.3, 0.3]) m.turn([[0, 0], [0.016, 0], [0.024, 0.12]], 8, x, z);
}); };
export const armchair = once((m) => {
  m.use(CLOTH).turn([[0, 0.16], [0.3, 0.16], [0.35, 0.2], [0.35, 0.32], [0, 0.34]], 20).bow(0.3, 0.43, Math.PI * 0.94, Math.PI * 2.06, 0.18, 0.74, 18);
  m.turn([[0, 0.34], [0.27, 0.34], [0.3, 0.37], [0.29, 0.44], [0.2, 0.47], [0, 0.475]], 20);
  m.use(WALNUT); for (const x of [-0.24, 0.24]) for (const z of [-0.24, 0.24]) m.turn([[0, 0], [0.014, 0], [0.022, 0.17]], 7, x, z);
});
export const lowTable = once((m) => { m.use(WALNUT).turn([[0, 0.36], [0.36, 0.36], [0.375, 0.37], [0.375, 0.39], [0.36, 0.4], [0, 0.4]], 26); m.use(BLACK).turn([[0, 0], [0.2, 0], [0.2, 0.012], [0.03, 0.03], [0.022, 0.36]], 18); });
export const table = once((m) => { m.use(LACQUER).box(0, 0.72, 0, 0.7, 0.035, 0.7, 0.014); m.use(BLACK).turn([[0, 0], [0.23, 0], [0.23, 0.014], [0.03, 0.035], [0.026, 0.72]], 18); });
export const chair = once((m) => {
  m.use(LACQUER).box(0, 0.44, 0, 0.42, 0.03, 0.42, 0.014); m.at([0, 0.62, -0.2], [-0.12, 0, 0], () => { m.box(0, 0, 0, 0.42, 0.26, 0.024, 0.012); });
  m.use(BLACK); for (const x of [-0.18, 0.18]) { m.tube([[x, 0, 0.19], [x, 0.44, 0.17]], 0.012); m.tube([[x, 0, -0.23], [x, 0.44, -0.185], [x, 0.84, -0.225]], 0.012); }
});
export const barStool = once((m) => { foot(m, 0.21, 0.7, BLACK); m.use(HIDE).turn([[0, 0.7], [0.16, 0.7], [0.19, 0.72], [0.19, 0.76], [0.16, 0.785], [0, 0.79]], 18); m.use(CHROME).tube(Array.from({ length: 17 }, (_, i): P3 => { const t = (i / 16) * Math.PI * 2; return [Math.cos(t) * 0.15, 0.3, Math.sin(t) * 0.15]; }), 0.009); });
export const seats = once((m) => {   // four in a row, for waiting
  m.use(STEEL).box(0, 0.36, -0.02, 2.2, 0.05, 0.07); for (const x of [-0.8, 0.8]) m.box(x, 0, -0.02, 0.06, 0.36, 0.06).box(x, 0, -0.02, 0.06, 0.03, 0.52, 0.012);
  m.use(HIDE); for (let k = 0; k < 4; k++) { const x = -0.825 + k * 0.55; m.box(x, 0.41, 0.03, 0.5, 0.05, 0.46, 0.022); m.at([x, 0.47, -0.2], [-0.2, 0, 0], () => { m.box(0, 0, 0, 0.5, 0.42, 0.045, 0.02); }); }
});
export const pendant = once((m) => {   // hangs from y = 0
  m.use(BLACK).tube([[0, 0, 0], [0, -0.62, 0]], 0.004, 4).use(LACQUER).turn([[0.17, -0.84], [0.155, -0.74], [0.09, -0.66], [0.03, -0.62], [0, -0.615]], 20).use(LIGHT).turn([[0, -0.80], [0.05, -0.795], [0.065, -0.76], [0.04, -0.71], [0, -0.7]], 12);
});
export const cup = once((m) => { m.use(LACQUER).turn([[0, 0], [0.027, 0], [0.037, 0.1], [0.032, 0.1], [0, 0.09]], 18).use(LACQUER2).turn([[0.039, 0.098], [0.039, 0.108], [0, 0.112]], 18).use(PAPER).tube([[0.008, 0.11, 0], [0.018, 0.17, 0]], 0.003, 4); });
export const mug = once((m) => {   // coffee, on its saucer
  m.use(PLATE).turn([[0, 0.003], [0.044, 0.003], [0.07, 0.011], [0.072, 0.0145], [0.045, 0.0085], [0, 0.0075]], 24)
    .turn([[0, 0.009], [0.021, 0.009], [0.024, 0.014], [0.036, 0.036], [0.04, 0.068], [0.0385, 0.0695], [0.036, 0.066], [0.033, 0.05]], 24)
    .tube([[0.037, 0.057, 0], [0.05, 0.057, 0], [0.057, 0.046, 0], [0.05, 0.034, 0], [0.034, 0.031, 0]], 0.0042, 6);
  m.use(stuff('#3b2114', 0.5)).turn([[0.0365, 0.06], [0, 0.0605]], 24);
});
export const meal = once((m) => {   // a tray with a bun, chips and a cup
  m.use(LACQUER).box(0, 0, 0, 0.42, 0.014, 0.3, 0.006); m.use(PAPER).box(-0.08, 0.014, 0.03, 0.2, 0.002, 0.18);
  m.use(stuff('#c98a43', 0.25)).turn([[0, 0.016], [0.05, 0.016], [0.053, 0.032], [0, 0.034]], 14, -0.08, 0.03).turn([[0.052, 0.062], [0.05, 0.078], [0.033, 0.094], [0, 0.1]], 14, -0.08, 0.03);
  m.use(stuff('#5a9a3a', 0.2)).turn([[0, 0.034], [0.06, 0.034], [0.06, 0.04], [0, 0.041]], 11, -0.08, 0.03); m.use(stuff('#4b2a1b', 0.2)).turn([[0, 0.041], [0.054, 0.041], [0.054, 0.055], [0, 0.056]], 14, -0.08, 0.03); m.use(stuff('#eeb53c', 0.2)).box(-0.08, 0.056, 0.03, 0.096, 0.006, 0.096);
  m.use(LACQUER2).saw([[0.03, 0.014], [0.1, 0.014], [0.115, 0.1], [0.015, 0.1]], -0.02, 0.02); m.use(stuff('#e9b850', 0.1)); for (let k = 0; k < 9; k++) m.at([0.03 + (k % 5) * 0.018, 0.08, -0.008 + (k % 3) * 0.008], [0, 0, (k % 4) * 0.12 - 0.18], () => { m.box(0, 0, 0, 0.01, 0.06, 0.01); });
});
export const jebena = once((m) => {   // the coffee table of the house: the clay pot, small cups, on its low table
  m.use(WALNUT).box(0, 0.2, 0, 0.66, 0.05, 0.42, 0.014).box(0, 0.09, 0, 0.6, 0.11, 0.36, 0.01); for (const x of [-0.28, 0.28]) for (const z of [-0.16, 0.16]) m.box(x, 0, z, 0.05, 0.1, 0.05, 0.01);
  m.use(PLATE); for (let k = 0; k < 9; k++) m.turn([[0, 0.25], [0.018, 0.25], [0.034, 0.285], [0.03, 0.285], [0.016, 0.258], [0, 0.257]], 9, -0.02 + (k % 3) * 0.095, -0.11 + Math.floor(k / 3) * 0.1);
  m.use(stuff('#2a1712', 0.36)).turn([[0, 0.25], [0.045, 0.25], [0.088, 0.29], [0.095, 0.34], [0.07, 0.4], [0.03, 0.45], [0.021, 0.53], [0.03, 0.56], [0, 0.558]], 16, -0.2);
  m.tube([[-0.12, 0.33, 0], [-0.075, 0.39, 0], [-0.055, 0.44, 0]], [0.017, 0.013, 0.01], 7); m.tube([[-0.225, 0.52, 0], [-0.29, 0.49, 0], [-0.31, 0.41, 0], [-0.28, 0.35, 0]], 0.009, 6);
});
export const coffeeMachine = once((m) => {
  m.use(STEEL).box(0, 0.06, -0.08, 0.74, 0.4, 0.38, 0.03).box(0, 0, 0.03, 0.74, 0.07, 0.56, 0.02).box(0, 0.3, 0.16, 0.74, 0.16, 0.2, 0.03);
  for (const x of [-0.19, 0.19]) { m.use(CHROME).turn([[0.036, 0.23], [0.042, 0.26], [0.042, 0.31]], 12, x, 0.17); m.use(BLACK).tube([[x, 0.245, 0.2], [x, 0.235, 0.34]], 0.014, 7, true); }
  m.use(PLATE); for (let k = 0; k < 14; k++) m.turn([[0, 0.46], [0.022, 0.46], [0.037, 0.51], [0.032, 0.51], [0, 0.48]], 9, -0.3 + (k % 7) * 0.1, -0.16 + Math.floor(k / 7) * 0.13);
});

// ---------- plants
export const palm = once((m) => {
  m.use(LACQUER).turn([[0, 0], [0.13, 0], [0.18, 0.05], [0.2, 0.34], [0.185, 0.35], [0.17, 0.3], [0, 0.3]], 20); m.use(stuff('#3d2c20')).turn([[0.175, 0.305], [0, 0.315]], 16);
  for (let k = 0; k < 21; k++) { const a = k * 2.399963, t = (k + 0.5) / 21; m.use(stuff(k % 3 ? '#3f7a3a' : '#5d9448', 0.2)); const r = 0.03, from: P3 = [Math.cos(a) * r, 0.32 + 0.35 * (1 - t), Math.sin(a) * r]; m.tube([[Math.cos(a) * r, 0.3, Math.sin(a) * r], from], 0.007, 4).leaf(from, a, 1.25 - 0.75 * t, 0.62 + 0.2 * Math.sin(k * 1.7), 0.15, 1.5); }
});
export const smallPlant = once((m) => {
  m.use(LACQUER).turn([[0, 0], [0.06, 0], [0.075, 0.11], [0.068, 0.11], [0, 0.095]], 14);
  for (let k = 0; k < 15; k++) { const a = k * 2.399963; m.use(stuff(k % 2 ? '#4d8a43' : '#6ba457', 0.18)).leaf([Math.cos(a) * 0.02, 0.095, Math.sin(a) * 0.02], a, 1.3 - 0.06 * k, 0.2 + 0.03 * Math.sin(k), 0.055, 1.7); }
});

// ---------- offices, banks, tills
export const screen = once((m) => { m.use(COAL).box(0, 0.14, 0, 0.56, 0.34, 0.03, 0.01).box(0, 0.012, -0.03, 0.05, 0.16, 0.025).box(0, 0, -0.02, 0.24, 0.012, 0.18, 0.005); m.use(SCREEN).box(0, 0.155, 0.0155, 0.53, 0.31, 0.002); m.use(BLACK).box(0, 0, 0.22, 0.42, 0.016, 0.13, 0.006); });
export const till = once((m) => { m.use(COAL).box(0, 0, 0, 0.34, 0.09, 0.36, 0.015).box(0, 0.09, -0.06, 0.05, 0.12, 0.05); m.at([0, 0.2, -0.02], [-0.35, 0, 0], () => { m.box(0, 0, 0, 0.32, 0.22, 0.03, 0.01).use(SCREEN).box(0, 0.015, 0.016, 0.29, 0.19, 0.002); }); });
export const officeChair = once((m) => {
  m.use(COAL); for (let k = 0; k < 5; k++) { const a = (k * Math.PI * 2) / 5; m.tube([[0, 0.09, 0], [Math.sin(a) * 0.28, 0.06, Math.cos(a) * 0.28]], [0.024, 0.014], 6, true).box(Math.sin(a) * 0.28, 0, Math.cos(a) * 0.28, 0.045, 0.055, 0.045, 0.018); }
  m.turn([[0.024, 0.08], [0.024, 0.42]], 8).use(CLOTH).box(0, 0.42, 0.01, 0.48, 0.08, 0.47, 0.035); m.at([0, 0.58, -0.22], [-0.12, 0, 0], () => { m.box(0, 0, 0, 0.44, 0.5, 0.06, 0.028); });
  m.use(COAL).tube([[0, 0.44, -0.2], [0, 0.52, -0.28], [0, 0.72, -0.28]], 0.017); for (const x of [-0.27, 0.27]) m.tube([[x * 0.8, 0.44, 0], [x, 0.5, 0], [x, 0.64, 0]], 0.012).box(x, 0.64, 0.01, 0.06, 0.025, 0.24, 0.011);
});
export const post = once((m) => { m.use(CHROME).turn([[0, 0], [0.16, 0], [0.16, 0.012], [0.03, 0.04], [0.024, 0.06], [0.024, 0.9], [0.034, 0.91], [0.034, 0.96], [0, 0.98]], 16); });
export const cashMachine = once((m) => {
  m.use(LACQUER).box(0, 0, 0, 0.72, 1.62, 0.6, 0.04); m.use(PLATE).box(0, 1.2, 0.29, 0.6, 0.3, 0.03, 0.01); m.use(COAL).box(0, 0.62, 0.285, 0.6, 0.56, 0.03, 0.01);
  m.at([0, 0.86, 0.3], [-0.22, 0, 0], () => { m.use(SCREEN).box(-0.06, 0, 0.012, 0.32, 0.25, 0.01); }); m.use(STEEL).box(0, 0.74, 0.36, 0.5, 0.03, 0.18, 0.008); for (let k = 0; k < 12; k++) m.box(-0.1 + (k % 3) * 0.045, 0.77, 0.31 + Math.floor(k / 3) * 0.032, 0.034, 0.008, 0.022);
  m.use(stuff('#59d08a', 0, { glow: 0.9 })).box(0.2, 0.96, 0.302, 0.09, 0.02, 0.004); m.use(BLACK).box(0, 0.66, 0.302, 0.3, 0.025, 0.006);
});

/** Colours for goods, clothes and hair, as light. */
export const dye = (...hex: string[]) => hex.map((h) => stuff(h).c);

/** A lamp on a rail under the ceiling (y = 0), looking down and to +z. */
export const spot = once((m) => {
  m.use(COAL).box(0, -0.03, 0, 0.05, 0.03, 0.09, 0.006).tube([[0, -0.03, 0], [0, -0.09, 0]], 0.008, 6);
  m.at([0, -0.13, 0.02], [0.75, 0, 0], () => { m.at([0, 0, -0.07], [Math.PI / 2, 0, 0], () => { m.use(LACQUER).turn([[0, 0], [0.036, 0], [0.042, 0.01], [0.042, 0.15], [0.038, 0.15]], 14).use(LIGHT).turn([[0.038, 0.142], [0, 0.14]], 14); }); });
});
// ---------- a large restaurant
export const bench = once((m) => {   // for two; its high back hides the next one
  m.use(COAL).box(0, 0, 0, 1.08, 0.12, 0.4); m.use(HIDE).box(0, 0.12, 0.02, 1.14, 0.2, 0.46, 0.02).box(0, 0.32, 0.04, 1.12, 0.13, 0.48, 0.055);
  m.at([0, 0.4, -0.17], [-0.1, 0, 0], () => { for (const x of [-0.28, 0.28]) m.box(x, 0, 0, 0.545, 0.56, 0.1, 0.045); });
  m.use(WALNUT).box(0, 0, -0.265, 1.18, 1.08, 0.035, 0.008);
});
export const longTable = once((m) => { m.use(LACQUER).box(0, 0.72, 0, 1.14, 0.035, 0.66, 0.014); m.use(BLACK).box(0, 0, 0, 0.5, 0.02, 0.5, 0.008).box(0, 0.02, 0, 0.07, 0.7, 0.07); });
export const kiosk = once((m) => {   // a tall screen to order at, its pictures come from three/shops.ts
  m.use(COAL).box(0, 0, 0, 0.52, 0.025, 0.4, 0.01).box(0, 0.025, -0.03, 0.3, 0.7, 0.08, 0.01); m.use(LACQUER).box(0, 0.62, 0, 0.6, 1.3, 0.1, 0.03);
  m.use(stuff('#f7f3ea', 0.3, { glow: 0.8 })).box(0, 0.87, 0.051, 0.52, 1.0, 0.004); m.use(BLACK).box(0, 0.67, 0.058, 0.12, 0.14, 0.03, 0.006);
});
export const slide = once((m) => {   // for the children: steps up, a small tower with a roof, the way down
  const post = stuff('#2f7a5b', 0.4), red = stuff('#c2352b', 0.42), sun = stuff('#e9b13a', 0.42), blue = stuff('#2f6fb0', 0.42);
  m.use(post); for (const x of [-0.42, 0.42]) for (const z of [-0.42, 0.42]) m.tube([[x - 0.7, 0, z], [x - 0.7, 1.95, z]], 0.035, 8);
  m.use(sun).box(-0.7, 0.92, 0, 0.92, 0.06, 0.92, 0.02); m.use(blue); for (const z of [-0.42, 0.42]) m.box(-0.7, 1.0, z, 0.78, 0.5, 0.03, 0.012);
  m.use(red).skin([[-1.24, 1.93], [-0.7, 2.36], [-0.16, 1.93]].map(([x, y]) => [-0.56, 0, 0.56].map((z): P3 => [x, y, z])), false);
  m.use(sun); for (let k = 0; k < 4; k++) m.box(-1.3 - (3 - k) * 0.16, 0.18 + k * 0.2, 0, 0.18, 0.04, 0.6, 0.012); m.use(blue); for (const z of [-0.32, 0.32]) m.at([-1.92, 0.02, z], [0, 0, -0.67], () => { m.box(0, 0, 0, 0.06, 1.15, 0.05, 0.015); });
  const run = [[-0.24, 0.97], [0.05, 0.9], [0.5, 0.56], [0.95, 0.26], [1.3, 0.16], [1.55, 0.16]];
  m.use(red).skin(run.map(([x, y]) => [[-0.33, 0.2], [-0.29, 0.03], [-0.2, 0], [0.2, 0], [0.29, 0.03], [0.33, 0.2]].map(([z, h]): P3 => [x, y + h, z])), false); m.box(1.42, 0, 0, 0.1, 0.15, 0.4);
});

// ---------- store rooms
/** A carton. It is 1 x 1 x 1 and gets its size when it is put down: its colour first, its tape second. */
export const carton = once((m) => { m.use(CLOTH).box(0, 0, 0, 1, 1, 1); m.use(CLOTH2).box(0, 0.7, 0, 0.12, 0.304, 1.008); m.use(PAPER).box(0.25, 0.18, 0.502, 0.32, 0.26, 0.004); });
export const crate = once((m) => {   // of plastic, open above
  m.use(LACQUER).box(0, 0, 0, 0.56, 0.02, 0.38);
  for (const s of [-1, 1]) m.box(s * 0.27, 0.02, 0, 0.02, 0.27, 0.38).box(0, 0.02, s * 0.18, 0.52, 0.27, 0.02).box(s * 0.275, 0.25, 0, 0.03, 0.04, 0.4).box(0, 0.25, s * 0.185, 0.56, 0.04, 0.03);
  m.use(BLACK); for (const s of [-1, 1]) m.box(s * 0.28, 0.16, 0, 0.004, 0.05, 0.14);
});
export const sack = once((m) => { m.use(CLOTH).sew([[0, 0.3, 0.17], [0.03, 0.36, 0.22], [0.09, 0.375, 0.235], [0.14, 0.34, 0.2], [0.165, 0.24, 0.12]], 14); m.use(CLOTH2); for (const s of [-1, 1]) m.box(s * 0.385, 0.07, 0, 0.07, 0.03, 0.26, 0.012); });
export const pallet = once((m) => { m.use(stuff('#b08a5a', 0.06)); for (const z of [-0.35, 0, 0.35]) m.box(0, 0, z, 1.0, 0.1, 0.09); for (let k = 0; k < 6; k++) m.box(-0.44 + k * 0.176, 0.1, 0, 0.12, 0.022, 0.8); });
export const handTruck = once((m) => {
  m.at([0, 0.09, 0], [-0.24, 0, 0], () => {
    m.use(LACQUER).tube([[-0.2, 0, 0], [-0.2, 1.05, 0], [-0.14, 1.18, -0.06], [0.14, 1.18, -0.06], [0.2, 1.05, 0], [0.2, 0, 0]], 0.015, 8); for (const y of [0.3, 0.6, 0.9]) m.tube([[-0.2, y, 0], [0.2, y, 0]], 0.012, 6);
    m.use(STEEL).box(0, -0.05, 0.11, 0.42, 0.014, 0.24);
  });
  for (const x of [-0.25, 0.25]) m.at([x, 0.12, -0.08], [0, 0, Math.PI / 2], () => { m.use(COAL).turn([[0, -0.026], [0.1, -0.026], [0.12, -0.014], [0.12, 0.014], [0.1, 0.026], [0, 0.026]], 16); m.use(STEEL).turn([[0, -0.03], [0.045, -0.03], [0.045, 0.03], [0, 0.03]], 12); });
});
export const ladder = once((m) => {
  m.at([0, 0, 0.34], [-0.2, 0, 0], () => { m.use(STEEL); for (const x of [-0.21, 0.21]) m.box(x, 0, 0, 0.028, 1.72, 0.06); for (let k = 1; k < 6; k++) m.box(0, k * 0.28, 0.01, 0.4, 0.022, 0.1); });
  m.at([0, 0, -0.36], [0.2, 0, 0], () => { m.use(STEEL); for (const x of [-0.18, 0.18]) m.box(x, 0, 0, 0.026, 1.7, 0.03); for (const y of [0.4, 1.0]) m.box(0, y, 0, 0.36, 0.03, 0.02); });
  m.use(LACQUER).box(0, 1.68, 0, 0.46, 0.05, 0.2, 0.015);
});

// ---------- small things for tables and shelves
export const vase = once((m) => { m.use(LACQUER).turn([[0, 0], [0.034, 0], [0.05, 0.03], [0.052, 0.075], [0.03, 0.13], [0.034, 0.15], [0.029, 0.15], [0.024, 0.13], [0, 0.12]], 14); });
export const towels = once((m) => { m.use(CLOTH); for (let k = 0; k < 6; k++) m.at([-0.1 + (k % 3) * 0.1 + (k > 2 ? 0.05 : 0), 0.047 + (k > 2 ? 0.085 : 0), 0], [Math.PI / 2, 0, 0], () => { if (k < 5) m.turn([[0, -0.11], [0.04, -0.11], [0.047, -0.1], [0.047, 0.1], [0.04, 0.11], [0, 0.11]], 10); }); });
export const combs = once((m) => {   // a jar with combs and scissors
  m.use(stuff('#2f7fc4', 0.7)).turn([[0, 0], [0.04, 0], [0.042, 0.005], [0.042, 0.12]], 12).turn([[0.041, 0.1], [0, 0.1]], 12);
  m.use(BLACK); for (const [x, z, t] of [[-0.015, 0.01, 0.1], [0.012, -0.012, -0.12], [0.016, 0.014, -0.05]]) m.at([x, 0.02, z], [0, x * 40, t], () => { m.box(0, 0, 0, 0.026, 0.2, 0.004); });
  m.use(CHROME).at([-0.004, 0.05, -0.014], [0, 0, 0.16], () => { m.tube([[0, 0, 0], [0, 0.14, 0]], 0.004, 4).tube(Array.from({ length: 9 }, (_, i): P3 => { const t = (i / 8) * Math.PI * 2; return [Math.cos(t) * 0.017, 0.157 + Math.sin(t) * 0.017, 0]; }), 0.0035, 4); });
});
export const clock = once((m) => {   // hangs on a wall, y = its middle; ten past ten
  m.at([0, 0, 0.02], [Math.PI / 2, 0, 0], () => { m.use(BLACK).turn([[0, 0.02], [0.17, 0.02], [0.18, 0.01], [0.18, -0.01]], 28); });
  m.use(PLATE).at([0, 0, 0.0], [Math.PI / 2, 0, 0], () => { m.turn([[0.166, 0.041], [0, 0.0411]], 28); });
  m.use(BLACK); for (let k = 0; k < 12; k++) { const t = (k / 12) * Math.PI * 2; m.at([Math.sin(t) * 0.145, Math.cos(t) * 0.145, 0.0415], [0, 0, -t], () => { m.box(0, -0.012, 0, k % 3 ? 0.005 : 0.009, 0.024, 0.002); }); }
  for (const [t, l, w] of [[-1.0, 0.085, 0.011], [1.05, 0.125, 0.008]]) m.at([0, 0, 0.044], [0, 0, -t], () => { m.box(0, -0.015, 0, w, l, 0.003); });
});
export const tray = once((m) => { m.use(LACQUER).box(0, 0, 0, 0.42, 0.012, 0.3, 0.005); m.use(PAPER).box(0, 0.012, 0, 0.34, 0.002, 0.23); });
