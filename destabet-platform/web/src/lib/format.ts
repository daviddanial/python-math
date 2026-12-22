import { isoToEth } from './ethcal';

export const etb = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `ETB ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Matches the live app wording: "21 days remaining" / "2 days passed" / "No bill date". */
export function daysLabel(days: number | null | undefined, empty = '—') {
  if (days === null || days === undefined) return empty;
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} passed`;
  return `${days} day${days === 1 ? '' : 's'} remaining`;
}

export const ethLabel = (iso: string | null | undefined) => (iso ? isoToEth(iso.slice(0, 10)).label : '—');

export const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10); // Addis Ababa (UTC+3, no DST)
