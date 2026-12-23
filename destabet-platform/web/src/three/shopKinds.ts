import { floorOrder } from './floors';

/**
 * The kinds of business a unit can be shown as in the 3D person view. Their interiors are made in three/shops.ts, which
 * is downloaded only when somebody starts a walk; this list is all the rest of the app needs.
 * The same names are stored with a unit (unit.shop_type, db/migrations/008_shop_type.sql and 009, api/src/routes/property.ts).
 */
export const SHOP_KINDS = {
  barber: "Men's hair salon",
  hair: "Women's hair salon",
  beauty: 'Beauty shop',
  nails: 'Nail salon',
  menswear: "Men's clothing",
  womenswear: "Women's wear & accessories",
  clothing: "Men's & women's clothing",
  lounge: 'Lounge & coffee',
  bank: 'Bank',
  fastfood: 'Fast food',
  office: 'Office',
  store: 'Store room',
  empty: 'Empty',
} as const;
export type ShopKind = keyof typeof SHOP_KINDS;
export const isShopKind = (v: unknown): v is ShopKind => typeof v === 'string' && Object.hasOwn(SHOP_KINDS, v);

const SHOPS: ShopKind[] = ['barber', 'hair', 'beauty', 'nails', 'menswear', 'womenswear'], GROUND: ShopKind[] = ['bank', 'lounge', 'fastfood'];

/**
 * What a unit is shown as while nobody has said what is in it: an example, always the same for the same unit, and never
 * the same as its neighbour's. Ground floor: bank, lounge, fast food; the shopping floors above: salons and clothes;
 * from the fifth floor up: offices. Underground: a unit without a shop front of its own (`front`) is a store room.
 */
export function exampleKind(floorKey: string, unit: string, front = true): ShopKind {
  const level = floorOrder(floorKey), n = Number(/\d+$/.exec(unit)?.[0].slice(-2) ?? 0);
  if (level < 0 && !front) return 'store';
  if (level === 0) return GROUND[n % GROUND.length];
  return level > 4 ? 'office' : SHOPS[(n + Math.max(0, level) * 2) % SHOPS.length];
}
