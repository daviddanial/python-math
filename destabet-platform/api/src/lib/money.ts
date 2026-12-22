/** Round half away from zero to 2 decimals, avoiding binary float artefacts (e.g. 1.005). */
export function round2(x: number): number {
  return Math.sign(x) * Math.round((Math.abs(x) + Number.EPSILON) * 100) / 100;
}

/** Rent is entered VAT-inclusive (MASTER_PROMPT_v2 §5.3); base and VAT are derived from it. */
export function splitVat(gross: number, rate: number): { gross: number; net: number; vat: number } {
  const net = round2(gross / (1 + rate));
  return { gross: round2(gross), net, vat: round2(gross - net) };
}

/** Whole calendar months + remaining days between two ISO dates, inclusive of both ends. */
export function monthsAndDays(fromIso: string, toIso: string): { months: number; days: number; paidDays: number } {
  const from = new Date(fromIso + 'T00:00:00Z');
  const to = new Date(toIso + 'T00:00:00Z');
  const paidDays = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  let months = 0;
  for (;;) {
    const next = new Date(from);
    next.setUTCMonth(from.getUTCMonth() + months + 1);
    // the month is complete if the day before `next` is still within the period
    if (next.getTime() - 86_400_000 <= to.getTime()) months++;
    else break;
    if (months > 1200) break;
  }
  const afterMonths = new Date(from);
  afterMonths.setUTCMonth(from.getUTCMonth() + months);
  const days = Math.round((to.getTime() - afterMonths.getTime()) / 86_400_000) + 1;
  return { months, days, paidDays };
}

/** Amount due: full months at the monthly gross rent, leftover days pro-rated on a 30-day month. */
export function rentDue(monthlyGross: number, fromIso: string, toIso: string) {
  const md = monthsAndDays(fromIso, toIso);
  return { ...md, amountDue: round2(monthlyGross * md.months + (monthlyGross / 30) * md.days) };
}

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
