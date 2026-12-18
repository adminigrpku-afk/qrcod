// Harga resmi ada di server. Angka dari browser tidak pernah dipercaya.
export const PLANS = {
  pro: { name: 'Pro', m: 49000, y: 39000 },
  biz: { name: 'Bisnis', m: 149000, y: 119000 },
};
export const TAX_RATE = 0.11; // PPN 11%

export function quote(plan, cycle) {
  const p = Object.hasOwn(PLANS, plan) ? PLANS[plan] : null;
  if (!p || (cycle !== 'm' && cycle !== 'y')) return null;
  const months = cycle === 'm' ? 1 : 12;
  const sub = p[cycle] * months;
  const tax = Math.round(sub * TAX_RATE);
  return { plan, cycle, name: p.name, months, sub, tax, total: sub + tax };
}
