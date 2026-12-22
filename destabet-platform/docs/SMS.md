# SMS rent reminders

**Settings → SMS reminders** (admin). Every day at the chosen hour (Addis Ababa time) the server works out who gets a message:

| When | Message | Who |
|---|---|---|
| N days before the rent due date (default 3) | friendly reminder | everyone with an active lease |
| same day, if the tenant paid late 2+ times in the last 12 months **and** "Send a firmer warning" is ticked (off by default) | **warning** (instead of the friendly one) | repeat late payers (same rule as the ⚑ flag) |
| on the due date | "due today" | everyone |
| the day after, then every N days while unpaid (default 7) | "not paid, X days late" | late payers |

- One SMS per tenant per day per kind, even with several units (units listed, amounts added up). A message is never queued twice (`dedupe_key`).
- `{due}` prints both calendars: `17 Dec 2026 (8 ታኅሣሥ 2019)`; `{due_et}` only the Ethiopian date (for the Amharic part), `{due_gc}` only the Gregorian one.
  Placeholders: `{name} {unit} {amount} {due} {due_et} {due_gc} {days} {late} {company} {phone}` (`{phone}` = the leasing phone from Settings → Public contact).
- The default texts are **Amharic + English in one message** (Amharic first). "Use the default Amharic + English texts" in Settings puts them back.
  A two-language message is longer: it usually costs 2–3 SMS parts; shorten it or keep one language if the price matters.
- By default everyone gets the same friendly reminder. The firmer text for repeat late payers is used only when the owner ticks "Send a firmer warning";
  its template box appears then.
- Texts are editable. Latin text: 160 characters per SMS. **Amharic: 70 characters per SMS**. Keep Amharic texts short (each part costs).
- Landline numbers (011…) are skipped. Phones are sent as `+2519XXXXXXXX` / `+2517XXXXXXXX` (Safaricom numbers work through gateways that cover both networks).
- **Preview today** shows what would go out; **Send today's now** runs it at once; **Send test** sends one message to a number you type.

## How messages leave the server: 3 ways

### 1. No API: CSV for Ethio Telecom group SMS (default, `SMS_PROVIDER=none`)
Messages wait in the queue. **Download CSV** gives `phone,message,kind` (phone as `2519XXXXXXXX`) and marks them *exported*.
Upload it to Ethio Telecom's bulk/group SMS service (business account at an Ethio Telecom enterprise / service centre).
If their upload template uses other column names, rename the header row; one message per line is already there.

### 2. An Ethiopian SMS gateway API (recommended for automatic sending)
Ethio Telecom does **not** publish a public SMS API: its developer portal covers telebirr, and bulk SMS is sold through service centres
(direct SMPP links need a company contract and a licence). Local aggregators connect to Ethio Telecom (and Safaricom) and give a
simple HTTPS API with a registered **sender name**:

| Provider (examples) | Notes from their pages, not verified |
|---|---|
| AfroMessage (afromessage.com) | Ethiopian; Ethio Telecom + Safaricom; token + identifier + sender name → `SMS_PROVIDER=afromessage` |
| SMSEthiopia (smsethiopia.com) | says INSA-licensed, direct Ethio Telecom integration; REST |
| eSMS Africa (esmsafrica.io) | REST and SMPP, sandbox, delivery webhooks |
| GeezSMS, FalconVAS, send.et, smshub.et, Lomisend | REST APIs, various plans |

Compare price per SMS (Amharic counts double), sender-name approval time and support before choosing.
Unregistered sender IDs are being blocked by Ethiopian networks: register the mall's name as sender ID with the provider.

```
# .env (or projects/<name>/.env) — never commit real values
SMS_PROVIDER=afromessage
SMS_API_TOKEN=<token from the provider dashboard>
SMS_IDENTIFIER=<identifier id>       # AfroMessage "from"
SMS_SENDER=<approved sender name>    # e.g. the mall name
# SMS_API_URL=https://api.afromessage.com/api/send   (default; check it on your account's API page)
```
Any other gateway with a JSON API: `SMS_PROVIDER=http`, `SMS_API_URL=<their send URL>`, `SMS_API_TOKEN=<key>`.
The server POSTs `{"to":"+2519…","message":"…","sender":"…"}` with `Authorization: Bearer <key>`; a 2xx answer = sent, the answer's
`id`/`message_id` is stored. If their API looks different, add a provider next to `afromessage` in `api/src/routes/sms.ts` (one function).
Then `docker compose up -d api` (or `scripts/project.sh <name> up`). The SMS card shows "Sending through …" when it is set.

### 3. Direct Ethio Telecom SMPP
Only with a signed Ethio Telecom contract and a short code / sender ID. Not built in: run an SMPP→HTTP bridge (e.g. Jasmin or Kannel)
on the VPS and point `SMS_PROVIDER=http` at it.

## Failures
A gateway error marks the message *failed* with the reason (e.g. `gateway 401: bad token`). It is retried on the next run, up to 3 times.
Cancel a queued or failed message from the list. Everything is in table `sms_message` and in the audit log.

## Sources (December 2026)
- Ethio Telecom developer portal (telebirr only): https://developer.ethiotelecom.et/
- SMS API options in Ethiopia (comparison): https://ethiodeploy.com/blog/ethiopia/sms-api-ethiopia
- SMSEthiopia: https://smsethiopia.com/ · eSMS Africa: https://esmsafrica.io/sms-api/ethiopia · FalconVAS: https://falconvas.com/
- send.et: https://send.et/ · smshub.et: https://smshub.et/ · Lomisend: https://lomisend.com/
- AfroMessage (news): https://shega.co/news/afromessage-is-rising-as-ethiopias-sms-powerhouse · community SDK: https://github.com/abduselam1/afromessage
- Sender ID registration in Ethiopia: https://support.twilio.com/hc/en-us/articles/37519128072475-How-to-Register-Your-Alphanumeric-Sender-ID-in-Ethiopia
- Ethio Telecom short codes / VAS requirements: https://www.ethiotelecom.et/preliminary-engagement-criteria-for-vas-mt-payment-api-service-partnership/
