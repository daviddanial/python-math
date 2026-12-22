/** Shop types for the demo units (job 8, first slice).
 *
 * INVENTED demo content: transcribed from the job-8 preview contact sheet (projects/medhanialem/shops.DEMO.csv).
 * The type cycles nails → menswear → womenswear → barber → hair → beauty over units 101–126.
 * Replace with the owner's real list when it arrives; units outside 101–126 keep the old seeded look.
 */
export type ShopType = 'nails' | 'menswear' | 'womenswear' | 'barber' | 'hair' | 'beauty';

export const SHOP_CYCLE: ShopType[] = ['nails', 'menswear', 'womenswear', 'barber', 'hair', 'beauty'];

export const SHOP_NAMES: Record<ShopType, string> = {
  nails: 'Nails', menswear: "Men's wear", womenswear: "Women's wear", barber: 'Barber', hair: 'Hair', beauty: 'Beauty',
};

/** The shop type of a unit number: 101–126 follow the preview sheet's cycle, anything else is null (old look). */
export function shopTypeOf(unit: string | null | undefined): ShopType | null {
  const m = /^(\d{3,})/.exec((unit ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 101 && n <= 126 ? SHOP_CYCLE[(n - 101) % SHOP_CYCLE.length] : null;
}
