import { getToken } from './api';
import { trackBusy } from './busy';

/** Photos are re-encoded in the browser (max 2400 px, JPEG 85 %: smaller, no GPS/EXIF); PDFs are sent as they are. */
export async function fileToBase64(file: File, maxPx = 2400): Promise<{ dataBase64: string; fileName: string }> {
  if (file.type.startsWith('image/')) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return { dataBase64: c.toDataURL('image/jpeg', 0.85).split(',')[1], fileName: file.name.replace(/\.(png|webp|heic|jpeg|jpg)$/i, '') + '.jpg' };
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { dataBase64: btoa(bin), fileName: file.name };
}

/** Opens a file the API serves only with the login token (documents): fetched, then shown from memory. */
export async function openProtected(path: string, download?: string) {
  const res = await trackBusy(fetch(`/api/v1${path}`, { headers: { authorization: `Bearer ${getToken()}` } }));
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? res.statusText);
  const url = URL.createObjectURL(await res.blob());
  if (download) Object.assign(document.createElement('a'), { href: url, download }).click();
  else window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** CSV that Excel opens with Amharic intact (UTF-8 BOM). */
export function downloadCsv(name: string, head: string[], rows: unknown[][]) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const text = [head.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}
