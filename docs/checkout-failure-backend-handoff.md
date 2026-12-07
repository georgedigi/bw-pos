# Backend handoff: checkout returns Failed after creating a POS row

Date: 2026-12-07. Scope: BudgetWear ERP `process.php`, `tp=booking-cash-payment`, all payment methods.

## Observed incident

The browser received HTTP 200 with this failure summary:

```json
{
  "message": "Failed",
  "invNo": "0",
  "delNo": "0",
  "vat": 0,
  "ttpAuto": null,
  "posSaleInsertId": 111888,
  "qrCode": "",
  "qrDate": null,
  "controlCode": null,
  "middlewareInvoiceNumber": null,
  "0": {
    "id": "111888",
    "rcp_no": "248831",
    "ptype": "CASH-CAXTON",
    "ptotal": "50",
    "cp": "0_",
    "uname": "Mercy_Nzula",
    "uid": "352",
    "customername": "CASH SALE-POS",
    "customerid": "8",
    "unique_identifier": "cart_yrR1796657299173",
    "cycle_id": "699",
    "branch_code": "006",
    "shift_no": "8562",
    "pdate": "2026-12-07 18:28:33",
    "status": "1",
    "branch_name": "CAXTON"
  }
}
```

Item: `AC0001-G1-00001`, ADULT SILK SCARF-G1-00001, quantity 1, reported available quantity 20, price/total 50, rate 16, tax field 8, no discounts, empty `tag_approval`. Cash payment amount 50, empty `Auto` and `TransID` (normal manual cash input). The frontend also sends `tag_strict=1`.

Confirmed: the endpoint reported failure and returned a POS row while invoice/delivery IDs remained zero. Unconfirmed: whether the row was committed and whether any stock, accounting, payment, or tax side effects committed. A receipt reference and row `status=1` alone cannot establish success. Missing QR fields alone do not identify the cause.

## Runbook for the backend engineer

1. Find the `booking-cash-payment` handler and follow every path that sets `message=Failed` or leaves `invNo` at zero. Search application/PHP/database logs around 18:28:33 Africa/Nairobi (15:28:33 UTC), accounting for the server's timezone.
2. Inspect the incident by POS ID **111888**, receipt reference **248831**, and unique identifier **cart_yrR1796657299173**, scoped to company **0_**. Use actual schema names; this frontend repository contains no PHP handler or database schema, so no executable repair SQL is supplied.
3. Trace the POS insert, invoice/header and line creation, delivery, stock update, payment posting, and any fiscal/middleware call. Record which stage failed, the original exception/SQLSTATE or upstream error, and which writes committed. Do not delete or replay the row before reconciling those writes.
4. Validate shift 8562/cycle 699, branch 006 mappings, cashier permissions, customer 8, item mappings, stock, tax configuration, and CASH-CAXTON ledger mapping. Investigate the tax values above; they are evidence to check, not a confirmed cause.
5. Check whether `tag_strict=1` plus empty `tag_approval` rejects this item. If approval is required, validate before any insert and return an explicit item-specific error. Do not disable tag approval to conceal the failure.
6. Check fiscal/middleware logs only if execution reached that stage. Determine whether fiscal failure should abort the sale or create a recoverable pending fiscal state according to the ERP's intended workflow. Do not fabricate invoice numbers or fiscal fields.
7. Reconcile this existing row, then repair the root cause and validate in the sandbox using the matrix below. Record the resulting invoice and accounting/stock reconciliation in the handoff response.

## Required implementation

### Atomic completion and recovery

- Validate the entire request before posting. Treat invoice creation, sale lines, stock, and ledger writes as one database transaction where feasible.
- Return Success only after the sale is committed. If external fiscal work cannot share the transaction, persist an explicit recoverable state and reconcile it; do not return a normal success receipt for a failed booking.
- Preserve and recover partial records. Document a reconciliation operation keyed by company and `unique_identifier`; do not instruct the cashier to create a new cart or charge again as a recovery mechanism.
- Log stage, correlation ID, unique identifier, POS ID, invoice ID, safe exception details, and upstream status. Never log credentials or full card data.

### Idempotency

- Enforce uniqueness on the appropriate company + `unique_identifier` scope, including concurrent requests.
- A repeated completed request must return the original confirmed receipt without posting again.
- A repeated failed/partial request must recover or return the existing state with a specific error. `Unique Identifier already Exist` is insufficient and must not imply successful completion.
- A timeout can occur after commit. Provide lookup/recovery by unique identifier, and document its request/response contract before the frontend integrates it.

### Response contract

Use JSON with `Content-Type: application/json`. Frontend supports `status`, `message`, and `Message` success labels, but choose a consistent `status` field. Do not emit PHP warnings/HTML into JSON. Never combine Success and Failed labels.

Confirmed success must include:

```json
{
  "status": "Success",
  "message": "Success",
  "invNo": "<actual nonzero committed invoice number>",
  "delNo": "<actual delivery number if applicable>",
  "posSaleInsertId": 111888,
  "0": {
    "id": "111888",
    "rcp_no": "<receipt reference>",
    "payments": "<JSON array string>",
    "pitems": "<JSON array string>"
  }
}
```

The example is abbreviated: preserve all existing receipt/customer/branch/totals fields. `payments` and `pitems` must be valid serialized arrays. Return actual fiscal fields if available; never fabricate QR/control codes. A cash-sale customer is independent of the tender: a CARD payment for CASH SALE-POS stays CARD in the receipt and ledger.

Failure or partial state should include:

```json
{
  "status": "Failed",
  "message": "Failed",
  "reason": "<specific cashier-safe cause>",
  "error_code": "<stable code for the failing stage>",
  "stage": "<actual failing stage>",
  "unique_identifier": "cart_yrR1796657299173",
  "posSaleInsertId": 111888,
  "invNo": "0",
  "retryable": false,
  "recovery_required": true
}
```

These additional diagnostic fields are proposed backend additions, not claims about existing API support. Set retry/recovery flags from actual state. HTTP 4xx/5xx responses must retain the structured error; HTTP 200 does not turn a Failed response into success.

### Card-specific requirements

Follow [card-terminal-payments-backend.md](card-terminal-payments-backend.md). Accept the CARD tender and retain `card_request_id`, `card_transaction_id`, reference, scheme, masked card and auth code. Validate amount, approval/verification, and whether already consumed; consume the card request atomically with the sale. Do not charge again to recover invoice failure.

A prior screenshot showed `Not verified with gateway (no Cybersource REST credentials)`. This is a separate configuration issue, not evidence explaining the cash failure. Configure the correct company/environment credentials and verify through the gateway for live payments; do not mark live payments verified solely from a phone result. Pending/unknown/verification states must remain distinguishable from decline and success.

## Validation matrix to run in sandbox

| Case | Required result |
| --- | --- |
| CASH-CAXTON, MPESA, CO-OP PDQ, EQUITY PDQ, CARD, each separately | One committed invoice, correct tender and amount, printable receipt |
| CASH SALE-POS and named customer | Correct customer; tender preserved |
| Mixed tenders and partial card payment | Complete only after full balance; no extra charge |
| Card declined/cancelled/expired/verifying/unknown | No successful card leg or sale based on that leg |
| Card approved then invoice failure | Approved request remains recoverable, not charged again |
| Exact same unique identifier twice and concurrent duplicates | One posting; original receipt or explicit recoverable state |
| Timeout before/after database commit | Lookup resolves actual state; retry cannot duplicate stock/ledger |
| Closed shift, invalid item/tax/account mapping, missing required tag approval | Specific error; no unnoticed partial posting |
| Simulated fiscal or database failure after POS insert | Rollback or explicit reconciliable state, not false success |
| Retry after correcting a partial failure | Existing row reconciled exactly once |
| Success receipt with and without fiscal metadata | Valid receipt; no invented tax fields |

For each run capture the unique identifier, sanitized request and response, stage logs, invoice ID, stock movement, payment ledger posting, and card consumption state where applicable. Send the root cause, patch, incident reconciliation result, and matrix results back to the frontend team.

## Frontend work delivered

- Shared success validation: explicit success, nonzero invoice, and readable receipt arrays; failure wins over conflicting labels.
- All tenders preserve ERP errors, including HTTP error bodies; partial result displays POS/receipt reference.
- Desktop/mobile retain cart and payments on failure/duplicate-ID; no automatic retry loop for the same card payment state.
- Submission guards prevent overlapping calls; a shared 45-second HTTP timeout replaces dangling timer races. Timeout messages require reconciliation rather than assuming no sale occurred.
- Offline checkout does not pretend data was saved to IndexedDB.
- Fully covered approved card payment uses the normal invoice/receipt flow; unconfirmed responses never print as success.
- Receipt page only loads the confirmed saved sale and does not fall back to an unrelated latest transaction. Receipt conversions preserve fiscal metadata; first issue is not labelled duplicate.

Frontend regression command: `node --test tests/*.test.cjs`. Type check: `./node_modules/.bin/tsc --noEmit --incremental false`. These do not replace the backend sandbox matrix; no live payment or ERP mutation was performed during this investigation.
