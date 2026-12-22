import { describe, expect, it } from 'vitest';
import { ethToIso, ethToJdn, gregToJdn, isoToEth, jdnToEth, jdnToGreg } from '../src/lib/ethcal.js';
import { monthsAndDays, rentDue, splitVat } from '../src/lib/money.js';
import { displayStatus } from '../src/routes/building3d.js';
import { parkingFee } from '../src/routes/parking.js';
import { sniffImage } from '../src/routes/public.js';
import { lateInfo } from '../src/routes/tenants.js';
import { DEFAULT_SMS, fillTemplate, normalizePhone, planReminders, providerFromEnv } from '../src/routes/sms.js';
import { polygonArea } from '../src/routes/map3d.js';
import http from 'node:http';

describe('VAT (gross entered, net derived) — screenshot pairs', () => {
  const pairs: [number, number][] = [[8000, 6956.52], [25000, 21739.13], [6000, 5217.39], [13000, 11304.35], [7500, 6521.74],
    [4000, 3478.26], [11000, 9565.22], [7000, 6086.96], [15000, 13043.48], [3000, 2608.7]];
  for (const [gross, net] of pairs) it(`${gross} → ${net}`, () => expect(splitVat(gross, 0.15).net).toBe(net));
  it('vat = gross − net', () => expect(splitVat(4000, 0.15).vat).toBe(521.74));
});

describe('Ethiopian calendar', () => {
  it.each([
    ['2024-09-11', '1 መስከረም 2017'], ['2023-09-12', '1 መስከረም 2016'], ['2027-09-11', '6 ጳጉሜ 2019'],
    ['2026-12-16', '7 ታኅሣሥ 2019'], ['2000-01-07', '28 ታኅሣሥ 1992'],
  ])('%s → %s', (iso, label) => expect(isoToEth(iso).label).toBe(label));
  it('round-trips 20 years', () => {
    for (let j = gregToJdn(2015, 1, 1); j < gregToJdn(2035, 1, 1); j++) {
      const e = jdnToEth(j); expect(ethToJdn(e.y, e.m, e.d)).toBe(j);
      const g = jdnToGreg(j); expect(gregToJdn(g.y, g.m, g.d)).toBe(j);
    }
  });
  it('rejects 6 ጳጉሜ in a non-leap year', () => expect(() => ethToIso(2018, 13, 6)).toThrow());
  it('accepts 6 ጳጉሜ 2019', () => expect(ethToIso(2019, 13, 6)).toBe('2027-09-11'));
});

describe('rent periods', () => {
  it('one full month', () => expect(monthsAndDays('2026-01-01', '2026-01-31')).toEqual({ months: 1, days: 0, paidDays: 31 }));
  it('month + days', () => expect(monthsAndDays('2026-01-15', '2026-02-20')).toEqual({ months: 1, days: 6, paidDays: 37 }));
  it('only days', () => expect(monthsAndDays('2026-03-01', '2026-03-10')).toEqual({ months: 0, days: 10, paidDays: 10 }));
  it('due = months × rent + days pro-rated', () => expect(rentDue(8000, '2026-01-15', '2026-02-20').amountDue).toBe(9600));
});

describe('3D display status', () => {
  it('overdue rent wins', () => expect(displayStatus('occupied', -2, -31)).toBe('rent_overdue'));
  it('expired contract (unit 204 case)', () => expect(displayStatus('occupied', 21, -68)).toBe('contract_expired'));
  it('due soon', () => expect(displayStatus('occupied', 5, 100)).toBe('rent_due_soon'));
  it('free', () => expect(displayStatus('free', null, null)).toBe('free'));
});

describe('parking fee (visitor tariff, customer pass)', () => {
  const t = { freeMinutes: 15, firstHour: 20, perExtraHour: 10, dailyMax: 100, customerFree: true };
  it('free minutes', () => expect(parkingFee(10, 'visitor', t, false)).toBe(0));
  it('first hour', () => expect(parkingFee(16, 'visitor', t, false)).toBe(20));
  it('each started extra hour', () => expect(parkingFee(61, 'visitor', t, false)).toBe(30));
  it('daily cap', () => expect(parkingFee(23 * 60, 'visitor', t, false)).toBe(100));
  it('two days = two caps', () => expect(parkingFee(30 * 60, 'visitor', t, false)).toBe(200));
  it('customer with pass parks free', () => expect(parkingFee(300, 'customer', t, true)).toBe(0));
  it('customer whose pass expired pays like a visitor', () => expect(parkingFee(61, 'customer', t, false)).toBe(30));
  it('no tariff set -> null', () => expect(parkingFee(61, 'visitor', null, false)).toBeNull());
});

describe('late payer flag', () => {
  it('overdue wins', () => expect(lateInfo([{ rentDays: -9 }, { rentDays: 3 }], 5)).toEqual({ lateFlag: 'overdue', overdueDays: 9, latePayments12m: 5 }));
  it('repeat late', () => expect(lateInfo([{ rentDays: 3 }], 2).lateFlag).toBe('repeat_late'));
  it('one late payment is not flagged', () => expect(lateInfo([{ rentDays: 3 }], 1).lateFlag).toBeNull());
  it('no leases', () => expect(lateInfo([], 0)).toEqual({ lateFlag: null, overdueDays: 0, latePayments12m: 0 }));
});

describe('photo type sniffing', () => {
  it('jpeg', () => expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg'));
  it('webp', () => expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp'));
  it('html is rejected', () => expect(sniffImage(Buffer.from('<html><script>'))).toBeNull());
});

describe('SMS reminders', () => {
  it('normalises Ethiopian phones', () => {
    expect(normalizePhone('0911 22-33-44')).toBe('+251911223344');
    expect(normalizePhone('0711223344')).toBe('+251711223344');
    expect(normalizePhone('251911223344')).toBe('+251911223344');
    expect(normalizePhone('+251911223344')).toBe('+251911223344');
    expect(normalizePhone('0111223344')).toBeNull(); // landline: no SMS
    expect(normalizePhone('12345')).toBeNull();
  });
  it('fills templates, leaves unknown placeholders', () => {
    expect(fillTemplate('Hi {name}, {x}  due {due}', { name: 'Hana', due: 'today' })).toBe('Hi Hana, {x} due today');
  });
  const base = { tenantId: 1, fullName: 'Hana Tesfaye', phone: '0911223344', rent: 25000 };
  const s = { ...DEFAULT_SMS, daysBefore: 3, overdueEvery: 7 };
  const plan = (rentDays: number | null, late = 0, extra: object[] = []) =>
    planReminders([{ ...base, leaseId: 1, unitNumber: '012', rentDays }, ...extra as never[]], new Map([[1, late]]), s, '2026-12-17', { name: 'Mall', phone: '0911000000' });
  it('before / due / overdue days', () => {
    expect(plan(3).map((p) => p.kind)).toEqual(['before']);
    expect(plan(2)).toEqual([]);
    expect(plan(0)[0]).toMatchObject({ kind: 'due', dueDate: '2026-12-17' });
    expect(plan(-1)[0]).toMatchObject({ kind: 'overdue', dueDate: '2026-12-16' });
    expect(plan(-2)).toEqual([]);
    expect(plan(-8)[0].kind).toBe('overdue');                  // again a week later
    expect(plan(-1)[0].dedupeKey).not.toBe(plan(-8)[0].dedupeKey);
    expect(plan(null)).toEqual([]);
  });
  it('repeat late payers: friendly reminder by default, the warning only when turned on', () => {
    expect(plan(3, 2)[0].kind).toBe('before');
    const p = planReminders([{ ...base, leaseId: 1, unitNumber: '012', rentDays: 3 }], new Map([[1, 2]]), { ...s, warnRepeat: true }, '2026-12-17', { name: 'Mall', phone: '' })[0];
    expect(p.kind).toBe('repeat');
    expect(p.body).toContain('paid late 2 times');
  });
  it('default texts are Amharic + English, with each calendar in its own language', () => {
    const b = plan(3)[0].body;
    expect(b).toContain('ውድ Hana፣ የሱቅ 012 ኪራይ ብር 25,000 እስከ 11 ታኅሣሥ 2019 ይከፈላል።');
    expect(b).toContain('is due on 20 Dec 2026. Mall 0911000000');
  });
  it('two units of one tenant due the same day → one SMS with both units and the sum', () => {
    const p = plan(0, 0, [{ ...base, leaseId: 2, unitNumber: '013', rent: 5000, rentDays: 0 }]);
    expect(p).toHaveLength(1);
    expect(p[0].body).toContain('012, 013');
    expect(p[0].body).toContain('30,000');
    expect(p[0].leaseIds).toEqual([1, 2]);
  });
  it('shows the due date in both calendars', () => {
    expect(planReminders([{ ...base, leaseId: 1, unitNumber: '012', rentDays: 0 }], new Map(), { ...s, tplDue: 'Due {due}' }, '2026-12-17', { name: 'M', phone: '' })[0].body).toBe('Due 17 Dec 2026 (8 ታኅሣሥ 2019)');
  });
  it('http gateway posts JSON with the token; errors carry the gateway answer', async () => {
    const got: { auth?: string; body: string }[] = [];
    const srv = http.createServer((req, res) => {
      let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
        got.push({ auth: req.headers.authorization, body: b });
        const fail = JSON.parse(b).to.endsWith('0');
        res.writeHead(fail ? 422 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(fail ? { error: 'bad number' } : { id: 77 }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/send`;
    const p = providerFromEnv({ SMS_PROVIDER: 'http', SMS_API_URL: url, SMS_API_TOKEN: 'tok', SMS_SENDER: 'MALL' });
    expect(p.ready).toBe(true);
    expect(await p.send('+251911223344', 'hello')).toEqual({ ref: '77' });
    expect(got[0]).toEqual({ auth: 'Bearer tok', body: JSON.stringify({ to: '+251911223344', message: 'hello', sender: 'MALL' }) });
    await expect(p.send('+251911223340', 'x')).rejects.toThrow('gateway 422: {"error":"bad number"}');
    srv.close();
    expect(providerFromEnv({}).ready).toBe(false);
    expect(providerFromEnv({ SMS_PROVIDER: 'afromessage' }).ready).toBe(false); // no token → not used
  });
});

describe('3D map shapes', () => {
  it('polygon area', () => {
    expect(polygonArea([[0, 0], [4, 0], [4, 3], [0, 3]])).toBe(12);
    expect(polygonArea([[0, 0], [1, 1], [2, 2]])).toBe(0);
  });
});
