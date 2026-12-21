# Parking: customers vs visitors, telebirr: research and what is built

## 1. Research summary (December 2026)

| Topic | What we found | Source |
|---|---|---|
| telebirr smart parking | Ethio telecom's smart parking (pilot in Sheger City, Nov 2024) lets drivers find free spaces and **pay through the telebirr Super App**. Parking operators can also become telebirr agents | [Ethio telecom](https://www.ethiotelecom.et/ethio-telecom-launches-innovative-smart-parking-system-in-shaggar-city/5/), [Telecompaper](https://www.telecompaper.com/news/ethio-telecom-launches-smart-parking-in-shaggar-city--1519291), [FanaMC](https://www.fanamc.com/english/ethio-telecom-unveils-smart-parking-system-in-sheger-city/) |
| Addis Ababa city parking | The city's Traffic Management Authority runs **cashless parking** in 10 lots with its own app. Drivers register their car, then enter the plate when they arrive. Paper receipts are gone | [Addis Fortune](https://addisfortune.news/addis-abebas-parking-system-goes-cashless) |
| telebirr for road services | Since April 2026, telebirr also handles expressway tolls (RFID) and road-service fees | [Developing Telecoms](https://www.developingtelecoms.com/telecom-technology/financial-services/20100-ethio-telecoms-telebirr-now-supports-automatic-toll-payments.html), [TechAfrica News](https://techafricanews.com/2026/04/10/ethiopia-introduces-telebirr-powered-digital-toll-payments-on-key-expressway/) |
| Paying a business with telebirr | Two ways: (a) a **merchant QR / short code**: the customer pays in the app, and the cashier reads the confirmation and transaction ID. No integration is needed. (b) the **H5 C2B web checkout API**: the merchant server creates an order and redirects to telebirr; telebirr calls back a "notify URL". This needs merchant onboarding with Ethio telecom, an app ID, a merchant code and keys | [Ethio telecom developer portal](https://developer.ethiotelecom.et/docs/In%20App%20SDK%20Integration/Introduction), [H5 C2B guide (mirror)](https://sandbox-doc-1.vercel.app/H5%20C2B%20Web%20Payment%20Integration/Introduction) |
| Mall parking practice | **Tenants and staff** get monthly passes: RFID, a registered plate or a card, with no ticket. **Visitors** pay an hourly tariff, often with free first hours and a daily cap. They pay by app or QR at pay stations. ANPR (plate cameras) replaces tickets in new malls | [TimeTec](https://www.timeteccloud.com/blog/essential-features-every-shopping-mall-parking-system-should-have/), [SKIDATA](https://www.skidata.com/en/business-areas/retail), [Khaleej Times](https://www.khaleejtimes.com/business/parkin-to-implement-ticketless-parking-at-dubais-al-ghurair-centre?amp=1) |

The H5 API documents we found are mirrors and community SDKs, not the official portal.
Use the **official developer portal** and the merchant agreement as the reference before building any API integration.

## 2. Design for this mall (about 100 customers)

| | **Customers** (tenants: about 100) | **Visitors** (non-customers) |
|---|---|---|
| Who | A tenant's car **registered** with its plate | Every other car |
| Set up by | Admin or manager: **Parking → Customer cars** (plate, car, pass end date) | Admin: **Settings → Parking rules** |
| Entry | Gate staff type the plate. A registered plate is recognised automatically as **customer** | The same screen; an unknown plate is a **visitor** |
| Fee | Free while the pass is valid (or the visitor tariff, if the admin unticks "customers park free") | Free minutes, then **first hour + each started extra hour**, capped **per day** |
| Payment | Covered by the pass | Cash, or **telebirr** to the mall's merchant ID. Staff enter the telebirr **transaction ID** at exit |
| Reserved spaces | `customer_spaces` of `capacity` (shown on the Dashboard) | The rest |
| What future tenants see | "Tenants get a parking pass for their car" | The tariff and the telebirr merchant ID, on the QR page |

## 3. What is built (this package)

- `parking_tariff`, set by the admin:
  - free minutes, first hour, each extra hour, daily maximum;
  - whether customers park free;
  - total spaces and customer spaces;
  - telebirr merchant ID.
- `vehicle` (customer cars), with `pass_until`. `POST /parking` recognises a registered plate and marks the session `customer`.
- Exit (`GET /parking/:id/fee`, `POST /parking/:id/exit`):
  - the fee is computed from the tariff and can be overridden (a waiver);
  - it records `payment_method` and `payment_ref` (the telebirr transaction ID).
- Dashboard: cars on site, split into customers and visitors, against capacity.
- QR visitor page: the visitor tariff and "pay with telebirr, merchant …".
- Tests: 8 unit tests for the fee rules, plus an integration test (customer free, visitor 20 ETB, telebirr reference stored).

## 4. Next steps (not built; owner decides)

1. **telebirr checkout API (C2B H5):**
   - Needs the merchant contract with Ethio telecom and API keys, given to the server as environment variables (never committed).
   - Add `POST /parking/:id/telebirr` (create order) and a notify-URL endpoint that verifies the signature, then closes the session as paid.
   - Test in the telebirr sandbox first.
2. **Plate camera (ANPR)** at the gate: a camera posts plates to `POST /parking` and `/exit`. The rules above stay the same.
3. **Monthly pass billing:** if customers pay for passes, add a "pass fee" to the tenant's bill, rather than a separate payment flow.
4. **Customer self-service:** tenants see their own cars and passes in the mobile app.
