# Card payments at the BudgetWear POS through a Tap to Pay phone ("Card Terminal"): backend

**From:** POS frontend (`bw-pos`) · **For:** BudgetWear ERP backend (`process.php`) · **Date:** 2026-12-04
**Status:** POS built and waiting on the ERP. The phone app (Digisales card APK, Card Terminal screen) is already built.
**This POS goes live first, so nothing below is optional unless it says so.**

> **Deploy and test on dev first: `https://budgetweardev.digerp.com/`**, company `0_`. Then production
> `budgetwear.digerp.com`.
>
> **Checked 2026-12-04:** on `budgetweardev.digerp.com`, `tp=pos_card_till_status` and `tp=tap_to_pay_config`
> both return an empty body. **None of this exists on the BW ERP yet.**
>
> The same feature was built and tested on the Jamii Dairy ERP (`jamiidairydev`) for the older POS. If the BW ERP
> runs the same `process.php` code, **port that work**, then fix the gaps in section 10 (found while testing there).
> If it doesn't, build everything from this document.

---

## 0. Checklist (what "done" means)

| # | Work | Section | Priority |
|---|---|---|---|
| 1 | Tap to Pay set up for BudgetWear: `tap_to_pay_config`, `tap_to_pay_register_device`, merchant ID and secret key | 2 | Blocks going live |
| 2 | Tables `pos_card_tills`, `pos_card_links`, `card_payment_requests` | 4 | Blocks going live |
| 3 | 7 POS operations (`pos_card_*`) | 6.1–6.7 | Blocks going live |
| 4 | 5 phone operations (`card_terminal_*`) | 6.8–6.12 | Blocks going live |
| 5 | Check every approval with Cybersource. Never trust the phone alone on live | 7 | Blocks going live |
| 6 | CARD leg on `tp=booking-cash-payment`, with the 3 refusal checks | 8 | Blocks going live |
| 7 | Role `mPosCardTerminal` in `tp=roles` | 3 | Blocks going live |
| 8 | Card details returned with the sale, so receipts and reprints show them | 8.3 | High |
| 9 | Background job: expire, time out and resolve requests | 7.3 | High |
| 10 | Reports: approved but not on a sale; daily reconciliation | 9 | High |

---

## 1. What this is

A cashier rings up a sale on the **BW POS** (web, laptop or phone) and picks **CARD**. A phone running the
Digisales **card APK** (Visa Tap to Pay SDK) sits on the counter with the **Card Terminal** screen open. It shows
"KES 2,500 · Tap card" by itself. The customer taps, and the POS learns the result within a couple of seconds and
adds it to the sale.

**The ERP is the go-between.** The POS and the phone never talk to each other. Both poll the ERP every ~2 s. There
are no WebSockets and no push notifications.

```
 BW POS (counter)               ERP  card_payment_requests             Phone (Card Terminal)
 ────────────────               ──────────────────────────             ─────────────────────
 pos_card_request_create  ───►  PENDING                           ◄─── card_terminal_poll (every ~2 s)
 pos_card_request_status  ───►                                    ───► request appears
   (every ~2 s)                 CLAIMED  (by phone X)             ◄─── card_terminal_claim
                                                                       Visa SDK charge(amount, reference)
                                APPROVED / DECLINED / CANCELLED   ◄─── card_terminal_result
                                / UNKNOWN (checked with Cybersource)
 sees APPROVED → adds CARD leg
 booking-cash-payment with      request marked used by the sale
   card_request_id
```

### Rules that keep the money safe

1. **The request exists before the payment.** The POS creates the request first. The phone can only charge a request
   the ERP gave it, and only **the amount the ERP stored**. Nothing is typed on the phone.
2. **The phone's word alone is not enough.** The ERP checks every APPROVED result with Cybersource (section 7)
   before the POS may use it.
3. **One approval per request, one sale per approval.** `request_id` and `transaction_id` are unique. A request can
   be used by only one sale.
4. **Never charge twice on "not sure".** A result the phone couldn't confirm becomes `UNKNOWN` and is resolved by a
   lookup, never by charging again. The POS never offers "charge again" while a request is open.
5. **No refunds from the POS or the phone.** Money back to a card is done in the ERP or the merchant portal against
   `transaction_id`.

---

## 2. Before anything: Tap to Pay for the BudgetWear company

The card phone only works if the ERP has set up Tap to Pay for the company. These operations are already specified
in `dairy-module-master/docs/tap-to-pay-credentials-backend.md`. On BW they must exist and answer for company `0_`:

| Operation | What the phone needs from it |
|---|---|
| `tp=tap_to_pay_config` | `enabled: true` for BudgetWear, the merchant ID and secret key, and whether this phone is allowed |
| `tp=tap_to_pay_register_device` | registers a phone after it is enrolled with Visa |
| `tp=tap_to_pay_setup` | first-time setup from a phone (optional if the ERP admin enters the keys) |

- **BudgetWear needs its own Cybersource merchant ID (MID)** for Tap to Pay, and the REST API keys for it (the same
  keys are used for `keys-sym-pos` and for the lookups in section 7). Sandbox first, then live.
- The phone signs in to the **BW company** (`budgetwear.digerp.com`, or dev) with a BW user. It then polls the BW
  ERP. It doesn't use the Jamii server.

---

## 3. Feature switch: role `mPosCardTerminal`

The BW POS has no settings feed like the old POS, so it uses the role list it already loads at sign-in, as it does
for Stock Take Approvals.

- Add a security role area with the key **`mPosCardTerminal`** (label: "POS Card Terminal").
- Give it to cashiers at branches that have a card phone. It must appear in the `tp=roles` response:

```json
["pPOS", "mBranchManager", "mPosCardTerminal", "..."]
```

- Without the key, the POS hides the CARD tender completely.
- **The POS reads roles at sign-in.** A user given the role must **sign out and in again** to see CARD.
- Server side, the role is not enough: every card operation must also refuse with `CARD_TERMINAL_DISABLED` when Tap to
  Pay is off for the company.

> If you would rather use an existing role key, tell us. It is one constant in the POS
> (`CARD_TERMINAL_ROLE` in `src/lib/card-terminal.ts`).

---

## 4. Tables (suggested)

### `pos_card_tills` (one row per POS browser = "counter")
| Column | Type | Notes |
|---|---|---|
| `id` | int PK | `till_id` in replies |
| `company` | varchar | `cp` |
| `device_id` | varchar(80) | POS browser id, e.g. `pos-web-5b1c9e0a7f2d4c11`. **Unique per company.** |
| `name` | varchar(60) | "Counter 1" |
| `loc_code` | varchar | store the POS sells from (`store` field) |
| `user_id` | int | last user who registered it |
| `last_seen_at` | datetime | updated by every POS card call |
| `created_at`, `updated_at` | datetime | |

### `pos_card_links` (which phone serves which counter)
| Column | Type | Notes |
|---|---|---|
| `till_id` | int FK | |
| `phone_device_id` | varchar(80) | the phone's `device_id` (as sent to `tap_to_pay_register_device`) |
| `phone_name` | varchar(80) | e.g. "Samsung SM-A155F" |
| `user_id` | int | user signed in on the phone when linked |
| `last_seen_at` | datetime | updated by `card_terminal_poll` |
| PK | (`till_id`, `phone_device_id`) | |

### `card_payment_requests`
| Column | Type | Notes |
|---|---|---|
| `request_id` | varchar(64) PK | Made by the POS: `pc-<time36>-<rand>`, 8–64 chars `A-Za-z0-9._:-`. Idempotency key. |
| `company` | varchar | |
| `till_id` | int FK | |
| `loc_code` | varchar | |
| `amount` | decimal(12,2) | > 0 |
| `currency` | char(3) | `KES` |
| `reference` | varchar(32) | **Made by the ERP**. Sent to Visa as the SDK `customIdentifier`. `PC` + a hash of `request_id`, upper-case, letters and digits, ≤ 24 chars. Unique. |
| `sale_ref` | varchar(64) | The POS cart id at request time (= the sale's `unique_identifier`). For information only: the sale can change after. |
| `customer_name` | varchar(120) | optional, shown on the phone |
| `status` | enum | section 5 |
| `status_reason` | varchar(255) | decline text, cancel reason |
| `claimed_by` | varchar(80) | phone device_id |
| `claimed_at` | datetime | |
| `cancel_requested` | tinyint | POS asked to cancel after the phone claimed it |
| `transaction_id` | varchar(64) | Visa / Cybersource transaction ID. **Unique** when not null. |
| `auth_code` | varchar(16) | |
| `card_scheme` | varchar(20) | VISA, MASTERCARD… |
| `card_masked` | varchar(32) | last 4 only, e.g. `**** **** **** 1234`. **Never store full card data.** |
| `phone_status` | varchar(16) | what the phone said: APPROVED / FAILED / CANCELLED / UNCONFIRMED |
| `verified` | tinyint | 1 only when Cybersource confirmed it (section 7) |
| `verified_at` | datetime | |
| `used_by_sale` | varchar | sale / receipt id once booked (section 8) |
| `used_at` | datetime | |
| `created_by` | int | POS user |
| `created_at`, `updated_at` | datetime | |

---

## 5. Request states

```
PENDING ──claim──► CLAIMED ──result──► APPROVED ──(sale booked)──► APPROVED + used_by_sale
   │                  │       ├──────► DECLINED
   │                  │       ├──────► CANCELLED        (customer/cashier closed the card screen)
   │                  │       └──────► UNKNOWN ──lookup──► APPROVED / DECLINED
   │                  └── no result in 10 min ─► UNKNOWN
   ├──POS cancel──► CANCELLED
   └──not claimed in 3 min──► EXPIRED
```

- `APPROVED`, `DECLINED`, `CANCELLED` and `EXPIRED` are **final**. A new attempt is a **new request**.
- `UNKNOWN` is not final. The ERP resolves it (section 7).
- **`APPROVED` goes to the POS only with `verified = 1`.** While checking, send `status: "VERIFYING"`. (The POS also
  treats `APPROVED` with `verified: false` as VERIFYING and won't use it.)
- A POS cancel on a `CLAIMED` request only sets `cancel_requested = 1`. The phone, which keeps polling while its card
  screen is open, closes the screen and reports `CANCELLED`. **If an approval still arrives it is stored as
  APPROVED** (money was taken), and the POS offers it to the cashier.

---

## 6. Operations

All are `POST {company_url}process.php`, multipart.

**How the BW POS calls them.** It sends the same fields as all its other calls, and **no Bearer token**
(no BW POS call sends one today). Authenticate them the same way you authenticate `tp=booking-cash-payment` from this POS.

| Field | Example | Notes |
|---|---|---|
| `tp` | `pos_card_request_create` | |
| `cp` | `0_` | company prefix |
| `id` | `104` | account id |
| `uname` | `digisoft_support` | user name |
| `store` | `006` | the user's `default_store` |
| `device_id` | `pos-web-5b1c9e0a7f2d4c11` | **new**: made by this browser once and kept. It is sent with every card call. It is the counter's identity. |

The phone sends its own standard fields, as it already does for the Tap to Pay calls.

**Reply envelope**, any HTTP status:
```json
{ "status": "SUCCESS", "message": null, "data": { } }
{ "status": "FAILED", "message": "Readable reason", "error_code": "CODE", "data": null }
```
The POS shows `message` to the cashier, so write it for a cashier. An empty or HTML body is read as "the server
doesn't support card payments yet".

### The request object (`data` of most calls)

```json
{
  "request_id": "pc-mi3k2f1a-x7q2",
  "till_id": 12,
  "till_name": "Counter 1",
  "loc_code": "006",
  "amount": 2500.00,
  "currency": "KES",
  "reference": "PC7Q2MI3K2F1A",
  "customer_name": "CASH SALE-POS",
  "status": "CLAIMED",
  "status_reason": null,
  "cancel_requested": false,
  "claimed_by": "a1b2c3d4",
  "claimed_by_name": "Samsung SM-A155F",
  "transaction_id": null,
  "auth_code": null,
  "card_scheme": null,
  "card_masked": null,
  "verified": false,
  "used_by_sale": null,
  "created_at": "2026-12-04T10:02:11+03:00",
  "updated_at": "2026-12-04T10:02:14+03:00",
  "server_time": "2026-12-04T10:02:15+03:00"
}
```
`status` is one of: `PENDING`, `CLAIMED`, `VERIFYING`, `APPROVED`, `DECLINED`, `CANCELLED`, `EXPIRED`, `UNKNOWN`.

### The counter object (`data` of 6.1, 6.2, 6.7)

```json
{
  "till_id": 12,
  "till_name": "Counter 1",
  "loc_code": "006",
  "phones": [
    { "phone_device_id": "a1b2c3d4", "phone_name": "Samsung SM-A155F", "user_name": "jdoe",
      "last_seen_at": "2026-12-04T10:02:13+03:00", "online": true }
  ]
}
```
`online` = `last_seen_at` within the last **15 s**.

---

### 6.1 `tp=pos_card_till_register` (POS)

Registers this browser as a counter, or renames it. Safe to repeat. The POS calls it by itself the first time CARD
is opened (name `POS <username>`), and when the cashier renames the counter.

| Field | Example | Notes |
|---|---|---|
| `device_id` | `pos-web-…` | required |
| `till_name` | `Counter 1` | required, 1–60 chars |
| `store` | `006` | |

Reply: the counter object. Errors: `CARD_TERMINAL_DISABLED`, `VALIDATION_ERROR`.

### 6.2 `tp=pos_card_till_status` (POS, every 10 s while CARD is open)

Field: `device_id`. Reply: the counter object, changing nothing except `last_seen_at`. `NOT_REGISTERED` when this
device has no counter yet (the POS then calls 6.1 by itself).

### 6.3 `tp=pos_card_request_create` (POS)

| Field | Example | Notes |
|---|---|---|
| `device_id` | `pos-web-…` | must be a registered counter |
| `request_id` | `pc-mi3k2f1a-x7q2` | made by the POS. **Idempotent:** the same id with the same amount returns the existing request; a different amount → `IDEMPOTENCY_KEY_REUSED`. The POS resends the same id after a timeout, so this matters. |
| `amount` | `2500.00` | > 0, 2 decimals. The POS never sends more than the sale's balance. |
| `currency` | `KES` | |
| `sale_ref` | `cart_000123…` | the cart id, which becomes the sale's `unique_identifier` |
| `customer_name` | `CASH SALE-POS` | optional |

Checks, in order:
1. Tap to Pay on for the company, else `CARD_TERMINAL_DISABLED`.
2. Counter registered, else `NOT_REGISTERED`.
3. Counter has at least one linked phone, else `NO_CARD_PHONE` ("Link a card phone to Counter 1 first").
4. No other `PENDING` / `CLAIMED` / `VERIFYING` / `UNKNOWN` request on this counter, else `TILL_BUSY` **with that
   request in `data`**. The POS then follows that request instead of creating a new one.

Reply: the request (`PENDING`). Put a warning in `message` when no linked phone is online.

### 6.4 `tp=pos_card_request_status` (POS, every 2 s while a request is open)

Fields: `request_id`, optional `refresh=1` (the cashier pressed "Check now": look up `UNKNOWN` / `VERIFYING` with
Cybersource now, without waiting for the background job). Reply: the request. `NOT_FOUND` if it isn't this company's.

### 6.5 `tp=pos_card_request_cancel` (POS)

Fields: `request_id`, `reason` (optional).
- `PENDING` → `CANCELLED`.
- `CLAIMED` → stays `CLAIMED`, `cancel_requested = true`.
- Anything else → unchanged.

Reply: the request as it is now.

### 6.6 `tp=pos_card_request_open` (POS, each time CARD opens)

Field: `device_id`. Reply: `{ "requests": [ …request objects… ] }` for this counter that still need the POS:
- everything not final, and
- `APPROVED` requests with `used_by_sale = null` from the last 24 h.

**This is how a charged card is never lost.** If the browser reloads, the cashier leaves the sale, or the sale is
cancelled after the card was approved, the POS shows "Approved card payment not on a sale" with **Add to sale**.

### 6.7 `tp=pos_card_phone_unlink` (POS)

The cashier unlinks a wrong, lost or replaced phone from the POS, without having the phone in hand.

| Field | Example | Notes |
|---|---|---|
| `device_id` | `pos-web-…` | this counter |
| `phone_device_id` | `a1b2c3d4` | from `phones[]` |

- Delete the `pos_card_links` row for **this counter and that phone only**. The phone's links to other counters stay.
- Safe to repeat: if the phone is already unlinked, reply `SUCCESS`.
- Only a counter of the caller's company, found by `device_id`. **Never take a `till_id` from the POS.**
- A request this phone already claimed still finishes and reports normally.
- After this, `card_terminal_poll` leaves the counter out of `tills`, and returns `"tills": []` (an empty list, not a
  missing key) when none is left.

Reply: the counter object with the phones still linked. Errors: `VALIDATION_ERROR`, `NOT_REGISTERED`.

---

### 6.8 `tp=card_terminal_tills` (phone)

Field: `device_id` (phone). Lists the company's counters, the phone user's store first, each with
`linked: true|false` for this phone.

```json
{ "tills": [ { "till_id": 12, "till_name": "Counter 1", "loc_code": "006", "store": "CAXTON",
               "last_seen_at": "…", "linked": true } ] }
```
Errors: `CARD_TERMINAL_DISABLED`, `DEVICE_NOT_ALLOWED` (the device register says this phone may not take cards).

### 6.9 `tp=card_terminal_link` (phone)

Replaces this phone's links.

| Field | Example | Notes |
|---|---|---|
| `device_id` | `a1b2c3d4` | phone |
| `device_name` | `Samsung SM-A155F` | |
| `till_ids` | `12,14` | comma list; empty = unlink from all |

Reply: same as 6.8. Only counters of the same company.

### 6.10 `tp=card_terminal_poll` (phone, every ~2 s while Card Terminal is open)

Field: `device_id`. Side effect: `last_seen_at = now()` on all this phone's links.

```json
{
  "request": { …request object or null… },
  "tills": [ { "till_id": 12, "till_name": "Counter 1" } ],
  "poll_ms": 2000
}
```
`request` is, in this order:
1. a request **claimed by this phone** that has no result yet (to resume after an app restart, and to pass on
   `cancel_requested`);
2. the **oldest** `PENDING` request on any counter linked to this phone.

`poll_ms` lets the ERP slow phones down (1000–15000).

### 6.11 `tp=card_terminal_claim` (phone)

Fields: `device_id`, `request_id`. Atomically `PENDING → CLAIMED` (`UPDATE … WHERE status='PENDING'`) so two phones
can't both take it. Claiming a request this phone already claimed returns it again (safe retry).

Reply: the request with `amount`, `currency` and `reference`. **The phone charges exactly these.**
Errors: `ALREADY_CLAIMED`, `REQUEST_CLOSED` (`data` = the request), `NOT_LINKED`.

### 6.12 `tp=card_terminal_result` (phone)

| Field | Example | Notes |
|---|---|---|
| `device_id` | `a1b2c3d4` | must equal `claimed_by` |
| `request_id` | `pc-mi3k2f1a-x7q2` | |
| `phone_status` | `APPROVED` | `APPROVED` / `FAILED` / `CANCELLED` / `UNCONFIRMED` |
| `transaction_id` | `a1b2c3…` | when the SDK has one |
| `amount` | `2500.00` | what the SDK charged |
| `currency` | `KES` | |
| `auth_code` | `123456` | |
| `card_scheme` | `VISA` | |
| `card_masked` | `**** **** **** 1234` | |
| `status_message` | `Declined by issuer` | SDK text |
| `sdk_created_at` | `1764572534000` | ms |

What the ERP does:
- `APPROVED`: check `amount` = stored amount and `currency` matches. If not, store it, set `UNKNOWN` with
  `status_reason = "Amount mismatch"`, and alert. Store the card fields, then check with Cybersource (section 7):
  `APPROVED` + `verified = 1`, or `VERIFYING` while it runs.
- `FAILED` → `DECLINED`. `CANCELLED` → **`CANCELLED`** (not DECLINED; see 10.2). `UNCONFIRMED` → `UNKNOWN`.
- **Idempotent:** the phone resends the same result until it gets `SUCCESS`. A resend with the same values returns
  the request as it is. A second, *different* approval for the same request is stored as an exception and alerted. It
  must be voided or refunded.
- An `APPROVED` result for a request that was `CANCELLED` / `EXPIRED` meanwhile is **still recorded as APPROVED**
  (money was taken). The POS gets it through 6.4 / 6.6.

Reply: the request as it is now.

---

## 7. Checking with Cybersource

The SDK (Visa Acceptance Devices / payworks `io.payworks` 2.118.0) charges through Cybersource. The phone sends our
`reference` as the transaction's `customIdentifier`.

### 7.1 Lookups (with BudgetWear's Cybersource REST keys)

- With a transaction ID: `GET /tss/v2/transactions/{transaction_id}`
- Without one: `POST /tss/v2/searches` with `"query": "clientReferenceInformation.code:<reference>"`, last 24 h.

Hosts: `apitest.cybersource.com` (test), `api.cybersource.com` (live), per the company's live flag.

Check the status (authorised / captured) **and the amount** before setting `verified = 1`.

### 7.2 No fallback on live

On the Jamii test, the ERP sent `verified: true` with
`status_reason: "Not verified with gateway (no Cybersource REST credentials)"`. That means it trusted the phone.

- **Sandbox only:** you may do that while the keys are missing, with that `status_reason`. The POS shows the reason
  to the cashier.
- **Live: never.** Until Cybersource confirms, keep the request `VERIFYING` or `UNKNOWN`. If neither lookup works for
  BudgetWear's Tap to Pay MID, **tell us before going live.**

### 7.3 Background job (every minute)

- Resolve `VERIFYING` and `UNKNOWN` requests younger than 48 h with the lookups above.
- `CLAIMED` with no result after 10 min → `UNKNOWN`.
- `PENDING` older than 3 min → `EXPIRED`.

---

## 8. Booking the sale: CARD leg on `tp=booking-cash-payment`

### 8.1 What the POS sends

The request is unchanged. The POS adds a CARD entry to `pospayments`:

```json
{
  "name": "CASH SALE-POS",
  "TransID": "a1b2c3d4e5f6",
  "TransAmount": "2500.00",
  "Auto": "a1b2c3d4e5f6",
  "TransTime": "20261204100215",
  "MSISDN": "",
  "Transtype": "CARD",
  "p": "",
  "Cheque": "",
  "card_request_id": "pc-mi3k2f1a-x7q2",
  "card_transaction_id": "a1b2c3d4e5f6",
  "card_reference": "PC7Q2MI3K2F1A",
  "card_scheme": "VISA",
  "card_masked": "**** **** **** 1234",
  "card_auth_code": "123456"
}
```

Things to know:
- `TransID` / `Auto` are the `transaction_id`, or the `reference` if Cybersource gave none.
- **`ttp` can be `CARD`**: the POS sends the type of the first payment added as `ttp`. Accept it.
- A sale can mix CARD with CASH, M-PESA or a bank account. Change is on the CASH leg (`balance`), as today. A CARD leg
  never has change.
- `unique_identifier` is the cart id: the same as `sale_ref` on the request.

### 8.2 Checks the ERP must make (refuse the sale if any fails)

When a payment has `card_request_id`:

| Check | Refuse with |
|---|---|
| The request exists in this company, `status = APPROVED` and `verified = 1` | `CARD_NOT_APPROVED` |
| `TransAmount` = request `amount`, and `card_transaction_id` = request `transaction_id` | `CARD_MISMATCH` |
| `used_by_sale` is null, or is this same sale | `CARD_ALREADY_USED` |

- Set `used_by_sale` and `used_at` **in the same DB transaction** as the sale.
- **An identical retry under the same `unique_identifier` must return the original receipt**, not an error. The POS
  times out after 45 s and the cashier presses Submit again with the same cart. Today a repeat gets
  "Unique Identifier already Exist". The POS then clears the cart as if it were done, so that path must still
  mean "this sale was booked".
- Refuse in the usual way (`status: "Failed"`, readable `Message`), and include the code in the text, e.g.
  `"CARD_ALREADY_USED: this card payment is already on receipt 0123"`. The POS shows `Message` as it is.
- A CARD leg **without** `card_request_id` must be refused: the card terminal always sends one. **Exception:** if
  a manual account from `tp=getManualBanks` has `ttp = "CARD"` (e.g. a PDQ machine), tell us first. That would mix
  with this tender, and we'd rather rename it (e.g. `PDQ`).

### 8.3 Accounting and what the sale returns

- Post CARD to the **card clearing account** for BudgetWear. Tell us which account, and the bank name on the
  invoice.
- Store the card fields with the payment, and **return them inside the sale's `payments` JSON** in the
  `booking-cash-payment` reply and in `tp=loadPOSTransaction` (reprints), as they were sent. The POS prints
  "CARD 2,500 / VISA ****1234 · Auth 123456" from them.
- The POS Z report groups by `Transtype`, so CARD is its own line as long as `payments` keeps `"Transtype": "CARD"`.
  Also put CARD on the shift close (`get_shift_collections` / `get_branch_daily_report`) as its own pay mode, not
  inside cash.

---

## 9. Reports and reconciliation

- **Approved but not on a sale:** `APPROVED` requests with `used_by_sale = null` older than 30 min, with counter,
  cashier, amount and card. Finance either attaches it to a sale or refunds it.
- **Daily:** compare the day's CARD legs and requests with the Cybersource transaction / settlement report, and flag
  differences.

---

## 10. Gaps found on the Jamii test (fix these when porting)

1. **Verification:** see 7.2. Approvals came back `verified: true` without a Cybersource lookup.
2. **Cancelled stored as declined:** a payment cancelled on the phone was stored as `DECLINED` with "Payment
   cancelled". `phone_status = CANCELLED` must become `CANCELLED`.
3. **Last 4 digits missing:** `card_masked` was null on approvals, so receipts had no last 4. Check whether the phone
   sends it and the ERP drops it.
4. **Booking checks (8.2) were never tested there.** Test them here (section 12, cases 11–13).

---

## 11. Error codes

| Code | When |
|---|---|
| `CARD_TERMINAL_DISABLED` | Tap to Pay off for the company |
| `DEVICE_NOT_ALLOWED` | phone not allowed in the device register |
| `NOT_REGISTERED` | POS device has no counter |
| `NO_CARD_PHONE` | counter has no linked phone |
| `TILL_BUSY` | counter already has an open request (`data` = that request) |
| `IDEMPOTENCY_KEY_REUSED` | same `request_id`, different amount |
| `NOT_FOUND` | unknown `request_id` |
| `NOT_LINKED` | phone not linked to the request's counter |
| `ALREADY_CLAIMED` | another phone claimed it |
| `REQUEST_CLOSED` | cancelled / expired / final (`data` = the request) |
| `CARD_NOT_APPROVED`, `CARD_MISMATCH`, `CARD_ALREADY_USED` | sale booking (8.2) |
| `VALIDATION_ERROR` | bad field (`errors: {field: message}`) |

---

## 12. Test plan (on `budgetweardev.digerp.com`, sandbox card)

Setup: give a test cashier `mPosCardTerminal`, sign in on the POS, sign in on the card phone with a BW user,
open Card Terminal and pick the counter.

1. POS → Pay → CARD: the counter registers by itself, and the phone shows as ready.
2. **Approved:** KES 100 → the phone pops up → test card → the POS adds the CARD payment → Submit → the receipt shows
   "VISA ****1234 · Auth …".
3. **Mixed:** KES 60 card + KES 50 cash on a KES 100 sale → booked, change 10 on the receipt.
4. **Declined** test card → the POS shows the decline and offers "Try again" (a new request).
5. Customer closes the card screen → `CANCELLED` (not DECLINED).
6. Cancel on the POS before the phone claims it → the phone never shows it.
7. Cancel on the POS after the claim, before the tap → the phone closes the screen → `CANCELLED`.
8. Airplane mode on the phone right after the tap → the POS shows "Not confirmed — checking" and no "charge again".
   Phone back online → result resent → `APPROVED`.
9. Reload the POS after an approval, before Submit → CARD offers "Approved card payment not on a sale" → Add to
   sale → book it.
10. Two phones linked to one counter → only one can claim.
11. Submit, then kill the network before the reply → submit again with the same cart → **one sale**, no
    `CARD_ALREADY_USED`.
12. Send a sale with a forged `card_request_id`, a changed amount, or another sale's request → refused.
13. Send a CARD leg with no `card_request_id` → refused.
14. Unlink the phone from the POS (Settings → Card payments → Unlink) → the phone shows "Choose your counter".
15. A user without the role → no CARD tender.
16. Z report and shift close show CARD as its own line. Daily reconciliation lists test 2's transaction.

---

## 13. Where the POS side lives (for reference)

| File | What |
|---|---|
| `src/lib/card-terminal.ts` | the calls above, the role key, the CARD leg |
| `src/components/card-payment.tsx` | the CARD panel: automatic registration, phone status, send, follow, cancel, approved-not-on-a-sale |
| `src/components/card-terminal-settings.tsx` | Settings → Card payments: counter setup/name, linked phones and unlinking |
| `src/store/card-store.ts` | counter name per browser, and "a card payment is open" (blocks Submit and leaving) |
| `src/components/common/payment-options.tsx` | CARD tile on the Pay page |
| `src/components/item-searchbox.tsx` | CARD tab in the phone-size Pay Now dialog |
