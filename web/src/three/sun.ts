import * as THREE from 'three';

/**
 * Where the sun stands over the building at a given hour, and what light and sky go with it.
 * The place is the building's own (Addis Ababa unless the model says otherwise), the day is today, and the building's front
 * faces the compass bearing written into the model (`front_bearing_deg` in the plan file): so the shop windows that get the
 * morning sun here are the ones that get it in the street. No sky photo, no download: colours by the height of the sun.
 */
export interface Place { lat: number; lon: number; zone: number; bearing: number }   // degrees; hours from UTC; compass bearing the front faces
export const ADDIS: Place = { lat: 9.0, lon: 38.79, zone: 3, bearing: 105.8 };

export interface Sky { top: string; mid: string; horizon: string; ground: string }
export interface SunState {
  from: [number, number, number];   // towards the sun (after dark: the moon), in the model's axes
  sun: string; power: number; shadow: number;
  sky: string; ground: string; hemi: number;       // light from the open sky and back from the ground
  ambientColor: string; ambientPower: number;
  lampColor: string; lampPower: number; floor: number;
  nightFactor: number;   // 0 = day … 1 = night: lit windows, lamps, stars
  bg: string;            // far distance, fog
  dome: Sky;
}

const RAD = Math.PI / 180, clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp;

/** Height above the horizon and compass bearing of the sun, in degrees (good to about half a degree). */
export function sunAt(hour: number, day: number, p: Place) {
  const b = (360 / 364) * (day - 81) * RAD, late = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);   // minutes
  const decl = -23.44 * Math.cos((360 / 365) * (day + 10) * RAD) * RAD, lat = p.lat * RAD;
  const turn = 15 * (hour + (4 * (p.lon - 15 * p.zone) + late) / 60 - 12) * RAD;
  const up = Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(turn));
  const az = Math.atan2(Math.sin(turn), Math.cos(turn) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI;
  return { up: up / RAD, az: (az / RAD + 360) % 360 };
}
export const dayOfYear = (d = new Date()) => Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 864e5);

/** The light by the height of the sun (degrees); between two rows it changes evenly. Night first, full day last. */
const ROWS: (Omit<SunState, 'from' | 'dome'> & { up: number; dome: Omit<Sky, 'ground'> })[] = [
  { up: -9, sun: '#b8c8ff', power: 0.42, shadow: 0.85, sky: '#8b9fd4', ground: '#1d2029', hemi: 0.62, ambientColor: '#c9d4ff', ambientPower: 0.2, lampColor: '#ffdcb0', lampPower: 1.15, floor: 0.45, nightFactor: 1, bg: '#121a30',
    dome: { top: '#02060f', mid: '#0a1430', horizon: '#232640' } },
  { up: -4.5, sun: '#b8c8ff', power: 0.12, shadow: 0.85, sky: '#98a5d8', ground: '#3a3742', hemi: 0.95, ambientColor: '#cfd4f5', ambientPower: 0.17, lampColor: '#ffdfb8', lampPower: 1.5, floor: 0.42, nightFactor: 0.72, bg: '#4b4d70',
    dome: { top: '#16264d', mid: '#4a5a94', horizon: '#c795a0' } },
  { up: -1, sun: '#ff9d66', power: 0.05, shadow: 0.95, sky: '#b9bfe6', ground: '#6f6668', hemi: 1.3, ambientColor: '#e9e4f5', ambientPower: 0.14, lampColor: '#ffe7c8', lampPower: 1.8, floor: 0.36, nightFactor: 0.42, bg: '#b9a8b8',
    dome: { top: '#35528e', mid: '#8d95c8', horizon: '#f6bb94' } },
  { up: 4, sun: '#ffae6e', power: 2.3, shadow: 1, sky: '#cfdaf6', ground: '#a19a94', hemi: 1.6, ambientColor: '#f6f0f0', ambientPower: 0.12, lampColor: '#fff0da', lampPower: 1.95, floor: 0.33, nightFactor: 0.12, bg: '#e9d9cf',
    dome: { top: '#4a78bb', mid: '#a3bce4', horizon: '#fbd6ad' } },
  { up: 14, sun: '#ffd9a6', power: 2.7, shadow: 1, sky: '#e0eafd', ground: '#b3aa9c', hemi: 1.62, ambientColor: '#ffffff', ambientPower: 0.12, lampColor: '#fff5e6', lampPower: 2.05, floor: 0.32, nightFactor: 0, bg: '#ece6de',
    dome: { top: '#4c80c2', mid: '#9fc1ea', horizon: '#f3e6d2' } },
  { up: 34, sun: '#fff1dc', power: 2.6, shadow: 1, sky: '#eef5ff', ground: '#b5ab9c', hemi: 1.58, ambientColor: '#ffffff', ambientPower: 0.12, lampColor: '#fff8ee', lampPower: 2.05, floor: 0.32, nightFactor: 0, bg: '#e9eef5',
    dome: { top: '#4f86c9', mid: '#9dc1ea', horizon: '#e9eef4' } },
];
const between = (a: string, b: string, t: number) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();

export function sunStateForHour(hour: number, place: Partial<Place> = {}, day = dayOfYear()): SunState {
  const p = { ...ADDIS, ...place }, { up, az } = sunAt(hour, day, p);
  const i = clamp(ROWS.findIndex((r) => r.up > up), 1, ROWS.length - 1), j = up >= ROWS[ROWS.length - 1].up ? ROWS.length - 1 : i;
  const a = ROWS[j - 1], b = ROWS[j], t = clamp((up - a.up) / (b.up - a.up), 0, 1);
  const c = (k: 'sun' | 'sky' | 'ground' | 'ambientColor' | 'lampColor' | 'bg') => between(a[k], b[k], t);
  const n = (k: 'power' | 'shadow' | 'hemi' | 'ambientPower' | 'lampPower' | 'floor' | 'nightFactor') => mix(a[k], b[k], t);
  const s = (k: 'top' | 'mid' | 'horizon') => between(a.dome[k], b.dome[k], t);
  // the front looks along +z and the building's length is +x; never flatter than 7 degrees, or one kerb darkens the whole street
  const e = Math.max(up, 7) * RAD, q = (az - p.bearing) * RAD;
  const from: [number, number, number] = up > -1 ? [-Math.sin(q) * Math.cos(e), Math.sin(e), Math.cos(q) * Math.cos(e)] : [-0.5, 0.85, -0.35];
  return {
    from, sun: c('sun'), power: n('power'), shadow: n('shadow'), sky: c('sky'), ground: c('ground'), hemi: n('hemi'),
    ambientColor: c('ambientColor'), ambientPower: n('ambientPower'), lampColor: c('lampColor'), lampPower: n('lampPower'), floor: n('floor'),
    nightFactor: n('nightFactor'), bg: c('bg'), dome: { top: s('top'), mid: s('mid'), horizon: s('horizon'), ground: c('bg') },   // under the horizon: the same haze the far houses fade into
  };
}
