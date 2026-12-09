// Shop helpers shared by the shop screen and the offline api: rarity, "new" items and the daily deals.
import SHOP from '../../shop.json';

const RARITY = new Map(SHOP.rarities.map(r => [r.id, r]));
// an item's rarity: set in shop.json, else from its price
export function rarityOf(item) {
  if (item.rarity && RARITY.has(item.rarity)) return RARITY.get(item.rarity);
  return SHOP.rarities.find(r => item.price <= r.upTo) || SHOP.rarities[SHOP.rarities.length - 1];
}
export const rarityRank = item => SHOP.rarities.indexOf(rarityOf(item));

// new for two weeks after the day it came into the shop
export const NEW_DAYS = 14;
export function isNew(item, today) {
  if (!item.added) return false;
  const age = (Date.parse(today + 'T00:00:00Z') - Date.parse(item.added + 'T00:00:00Z')) / 86400000;
  return age >= 0 && age < NEW_DAYS;
}

// Today's deals, the same pick as the server (backend DealService.java: keep both in step). The online shop asks the
// server (GET /api/shop/deals); this one is for the offline shop.
export function dealsFor(day) {
  const cfg = SHOP.deals; if (!cfg) return [];
  const pool = SHOP.items.filter(i => !i.pass && i.price >= cfg.minPrice);
  const epochDay = Math.round(Date.parse(day + 'T00:00:00Z') / 86400000);
  let x = (Math.imul(epochDay, 1103515245) + 12345) | 0; if (x === 0) x = 1;
  const next = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
  const out = [], steps = (cfg.maxOff - cfg.minOff) / 5 + 1;
  for (let k = 0; k < cfg.count && pool.length; k++) {
    const it = pool.splice(Math.floor(next() * pool.length), 1)[0];
    const off = cfg.minOff + Math.floor(next() * steps) * 5;
    out.push({ id: it.id, price: Math.round(it.price * (100 - off) / 100 / 5) * 5, was: it.price, off });
  }
  return out;
}
