# Delete one item from a held cart, with a reason: backend

**From:** POS frontend (`bw-pos`) · **For:** BudgetWear ERP backend (`process.php`) · **Date:** 2026-12-04
**Status:** POS built and waiting on the ERP. Until `tp=delete_held_cart_item` exists, the POS shows
"The ERP does not support deleting a held cart item yet" and nothing is deleted.

> **Deploy and test on dev first: `https://budgetweardev.digerp.com/`**, company `0_`. Then production
> `budgetwear.digerp.com`.

---

## 0. Checklist (what "done" means)

| # | Work | Section | Priority |
|---|---|---|---|
| 1 | New operation `tp=delete_held_cart_item` | 3 | Blocks going live |
| 2 | Check the approver's username, password and `edit_cart` right inside that call | 3.2 | Blocks going live |
| 3 | New log table `pos_held_cart_item_deletes` | 4 | Blocks going live |
| 4 | ERP report **Held Cart Item Deletes**, separate from the whole-cart clears | 5 | High |
| 5 | Leave `tp=update_held_transactions` (whole-cart Clear) working as it does now | 2 | Must not break |

---

## 1. What this is

On the POS **Transactions → Held** tab every held cart card has a **Clear** button that clears the whole cart
(`tp=update_held_transactions`). Users asked to remove **one wrong line** without throwing away the whole cart.

Now each line on a held cart card has a red trash button. Pressing it opens **Delete item from held cart**:

```
┌ Delete item from held cart ──────────────────────┐
│ POS 2974. Only this line is removed; the rest    │
│ of the cart stays on hold.                       │
│ ┌──────────────────────────────────────────────┐ │
│ │ POLO DRESS-G3-00739            1.00 x KES 0  │ │
│ └──────────────────────────────────────────────┘ │
│ Reason *            [ required, max 255 chars ]  │
│ Authorization username [                ]        │
│ Authorization password [                ]        │
│                         [Cancel] [Delete item]   │
└──────────────────────────────────────────────────┘
```

- **Who may delete:** the same people who may Clear a held cart today, i.e. anyone whose user has the
  `edit_cart` right as `tp=action_authorize` checks it. No new role.
- **A reason is required.** The POS will not send without one (at least 3 characters), and the ERP must refuse an
  empty one too.
- **The last line cannot be deleted this way.** The POS tells the user to use **Clear**; the ERP must refuse it as
  well. Whole-cart and single-line deletes stay two separate actions and two separate records.

---

## 2. Two separate actions

| | Whole cart (exists) | One line (new) |
|---|---|---|
| POS button | **Clear** at the bottom of the card | trash icon on the line |
| Operation | `tp=update_held_transactions` | `tp=delete_held_cart_item` |
| Cart afterwards | status `2` (Cleared), leaves the Held tab | stays status `0` (On Hold) with one line fewer |
| Reason | none today | required |
| Approver checked | on the POS only (`action_authorize` call first) | **by the ERP inside the same call** |
| Logged in | (whatever is logged today) | new table `pos_held_cart_item_deletes` |
| ERP report | Held Cart Clears | **Held Cart Item Deletes** (new) |

Do not change `update_held_transactions`. Do not reuse it for single lines.

---

## 3. `tp=delete_held_cart_item`

### 3.1 Request (POST, `multipart/form-data`, to `process.php`)

| Field | Example | Meaning |
|---|---|---|
| `tp` | `delete_held_cart_item` | |
| `cp` | `0_` | company prefix |
| `posid` | `a1b2c3d4-...` | the held cart's `unique_identifier`. The **same id** Clear sends as `posid` to `update_held_transactions` |
| `line_no` | `1` | 0-based position of the line in the cart's `pitems` JSON array, as the POS displayed it |
| `item_option_id` | `POLO DRESS-G3-00739` | that line's `item_option_id`, to check the line is the one the user saw |
| `quantity` | `1.00` | that line's `quantity`, same purpose |
| `reason` | `Customer changed mind on size` | required, trim it, max 255 characters |
| `username` | `caxton.sup` | approver's ERP username |
| `password` | `••••••` | approver's ERP password |
| `action` | `edit_cart` | the right being used (same value Clear uses with `action_authorize`) |
| `user_id` | `57` | id of the cashier logged in on the POS (who pressed the button) |

### 3.2 What the ERP must do, in order

1. **Check the approver.** Same check as `tp=action_authorize` with `action=edit_cart`: user exists, active,
   password matches, user has the `edit_cart` right. If not:
   `{"status":"Failed","message":"Unauthorized to perform this action"}`. Never say which part was wrong.
2. **Check the reason.** Trimmed, 3 to 255 characters. Else `"message":"Enter the reason for deleting this item"`.
3. **Load the held cart** by `posid` from the same table `loadHeldTransaction` reads. It must exist, belong to
   company `cp`, and have **status `0`**. Else `"message":"This cart is no longer on hold. Refresh the list."`
4. **Lock the row** (`SELECT ... FOR UPDATE` inside a DB transaction) so two deletes on the same cart cannot overwrite
   each other.
5. **Find the line.** Decode `pitems`. The line at `line_no` must have the same `item_option_id` and the same
   quantity (compare as numbers). If not, look for the first line that matches both; if none:
   `"message":"The cart has changed. Refresh the list and try again."`
6. **Refuse the last line.** If the cart has one line: `"message":"This is the only item in the cart. Use Clear instead."`
7. **Remove the line** from the array and re-index it (a plain JSON array, no gaps).
8. **Recompute the cart totals** from the lines that are left, the same way they are computed when a cart is held:
   `ptotal` (sum of line `total`), `vat_amount`, and `discount_summary` if the removed line had a discount.
9. **Save** `pitems`, `ptotal`, `vat_amount` (and `discount_summary`) on the held cart. Status stays `0`.
10. **Write the log row** (section 4) in the same DB transaction, then commit.
11. **Answer:**

```json
{ "status": "Success", "message": "Item removed", "ptotal": "1200.00", "items_left": 1 }
```

Every failure answers `{"status":"Failed","message":"<text the cashier can read>"}` with HTTP 200. The POS shows
`message` as is. Never answer with an empty body or a PHP warning.

### 3.3 Things that must not happen

- No stock movement. A held cart has not been sold, so nothing is reversed.
- No delete of the whole cart and no status change, even if something fails half way (roll back).
- No password or password hash written to the log or to error logs.

---

## 4. Table `pos_held_cart_item_deletes`

```sql
CREATE TABLE `0_pos_held_cart_item_deletes` (
  `id`                INT AUTO_INCREMENT PRIMARY KEY,
  `pos_unique_id`     VARCHAR(100)  NOT NULL,   -- posid / unique_identifier
  `pos_id`            INT           NULL,       -- the held cart row id ("POS 2974")
  `branch_code`       VARCHAR(20)   NULL,
  `shift_no`          VARCHAR(50)   NULL,
  `line_no`           INT           NOT NULL,
  `item_option_id`    VARCHAR(100)  NOT NULL,
  `item_option`       VARCHAR(255)  NULL,       -- description as shown
  `quantity`          DECIMAL(15,4) NOT NULL,
  `price`             DECIMAL(15,4) NULL,
  `line_total`        DECIMAL(15,4) NULL,
  `line_json`         TEXT          NOT NULL,   -- the removed pitems element, as it was
  `cart_total_before` DECIMAL(15,4) NULL,
  `cart_total_after`  DECIMAL(15,4) NULL,
  `reason`            VARCHAR(255)  NOT NULL,
  `requested_by`      INT           NULL,       -- user_id (cashier on the POS)
  `approved_by`       INT           NOT NULL,   -- id of the approver from step 1
  `approved_by_name`  VARCHAR(100)  NULL,
  `deleted_at`        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY `idx_pos_unique_id` (`pos_unique_id`),
  KEY `idx_deleted_at` (`deleted_at`),
  KEY `idx_branch` (`branch_code`, `deleted_at`)
);
```

Use the company prefix like every other table (`0_` shown).

---

## 5. ERP report: Held Cart Item Deletes

A new report under the POS reports menu, **next to but separate from** the held cart (whole-cart) clears:

- **Filters:** date range, branch, approver, cashier.
- **Columns:** date and time, branch, POS no., item, qty, price, line total, reason, cashier, approver,
  cart total before, cart total after.
- Clicking a POS no. opens the held cart as it is now (lines left).
- Export to Excel / PDF like the other POS reports.

The existing whole-cart clear report (or list) stays as it is and is titled **Held Cart Clears**, so the two are not
mixed.

---

## 6. Tests (on dev, company `0_`)

Set up a held cart with 3 lines from the POS (Hold), note its `unique_identifier`.

| # | Do | Expect |
|---|---|---|
| 1 | Delete line 1 with a valid approver and a reason | Success, `items_left: 2`, card shows 2 lines and the new total, log row written |
| 2 | Same, wrong password | Failed "Unauthorized to perform this action", nothing changed, no log row |
| 3 | Approver without `edit_cart` | Same as 2 |
| 4 | Empty / 2-character reason | Failed "Enter the reason...", nothing changed |
| 5 | Send `line_no` of a line that was already deleted (stale card) | Failed "The cart has changed...", nothing changed |
| 6 | Delete down to one line, then try the last one | Failed "...Use Clear instead.", cart unchanged |
| 7 | Clear the cart (whole cart), then try to delete a line from the old card | Failed "This cart is no longer on hold..." |
| 8 | Two deletes on the same cart at the same moment | Both apply correctly or one fails cleanly; `pitems` never loses a line it should keep |
| 9 | Open the cart on the POS after a delete and complete the sale | Sale has only the lines left, totals right |
| 10 | Whole-cart Clear still works | Unchanged behaviour |

Example call:

```bash
curl -s https://budgetweardev.digerp.com/process.php \
  --form-string tp=delete_held_cart_item --form-string cp=0_ \
  --form-string posid=<unique_identifier> --form-string line_no=1 \
  --form-string item_option_id='POLO DRESS-G3-00739' --form-string quantity=1.00 \
  --form-string reason='Wrong size picked' \
  --form-string username=<approver> --form-string password=<password> \
  --form-string action=edit_cart --form-string user_id=<cashier id>
```

---

## 7. POS side (done, for reference)

- `src/components/common/transaction-card.tsx`: trash button per line on held carts (status `0`), the dialog,
  last-line guard, and after Success it also removes the line from the copy of the held cart kept on the device
  (IndexedDB), so **Open** does not bring it back. Then the list reloads.
- `src/lib/actions/user.actions.ts`: `submit_delete_held_cart_item_request` sends the fields in 3.1 and reads
  `status` / `message`.
