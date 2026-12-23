import { useEffect, useState } from 'react';
import { Icon } from '../icons';
import { lookColor, STATUS_COLORS, type CameraPreset, type DisplayStatus, type Look } from './Building';

/** What lies over the 3D when one looks at the building from outside (pages/Building3D.tsx): what the colours mean and how
 *  many units there are of each, the views that are one press away, and the time of day. */

/** The address of the surroundings (roads, neighbours, trees), if they are published next to the building's model. `shown`: ask
 *  for them only when the building is on the screen. ?v=: /models/ is cached for a year as immutable and this file keeps its
 *  name, so a new model version (scripts/build_3d.sh republishes both) must give it a new address too. */
export function useSite(model: { url: string; version?: number } | null | undefined, shown: boolean): string | null {
  const [found, setFound] = useState<string | null>(null), url = model?.url, version = model?.version ?? 0;
  useEffect(() => {
    if (!url || !shown) return;
    const site = url.replace(/(_v\d+)?\.glb(\?.*)?$/, '_site.glb');
    if (site === url) return;
    let gone = false;
    fetch(site, { method: 'HEAD' }).then((r) => { if (r.ok && !gone) setFound(`${site}?v=${version}`); }).catch(() => {});
    return () => { gone = true; };
  }, [url, version, shown]);
  return found;
}
/** Whose map the surroundings are made from: always readable while they are shown (ODbL). */
export const MapBy = () => <a className="map-by" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">Map © OpenStreetMap contributors (ODbL)</a>;

export function Legend({ counts, look }: { counts: Partial<Record<DisplayStatus, number>>; look: Look }) {
  const list = (Object.entries(STATUS_COLORS) as [DisplayStatus, string][]).filter(([k]) => counts[k]);
  if (!list.length) return null;
  return (
    <ul className="legend on3d" aria-label="Units by status">
      {list.map(([k, c]) => <li key={k}><i style={{ background: lookColor(c, look, k) }} />{k.replace(/_/g, ' ')} <b>{counts[k]}</b></li>)}
    </ul>
  );
}

const VIEWS: [CameraPreset, string, string][] = [
  ['hero', 'Front', 'The whole building, from above the roundabout'], ['entrance', 'Entrance', 'The main door and the shops beside it'],
  ['corner', 'Corner', 'The glass corner at the end of the building'], ['tower', 'Tower', 'The tower, floors 5 to 10'], ['top', 'Top', 'Straight down on the roof'],
];
export const clock = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'}`;

/** One press flies to a view. The clock moves the sun over Addis Ababa: long shadows in the morning, a warm evening, night. */
export function ViewBar({ onView, hour, onHour }: { onView: (id: CameraPreset) => void; hour: number | null; onHour: (h: number | null) => void }) {
  const [open, setOpen] = useState(hour !== null);
  return (
    <div className="view-bar on3d" role="group" aria-label="Views">
      {VIEWS.map(([id, name, tell]) => <button key={id} title={tell} onClick={() => onView(id)}>{name}</button>)}
      <button className="ico" aria-pressed={open} title="Time of day: move the sun" onClick={() => { setOpen(!open); onHour(open ? null : 16); }}>
        <Icon name="sun" size={16} />{hour === null ? 'Time' : clock(hour)}</button>
      {open && <input type="range" min={6} max={21} step={0.5} value={hour ?? 13} aria-label="Time of day" aria-valuetext={clock(hour ?? 13)} onChange={(e) => onHour(+e.target.value)} />}
    </div>
  );
}
