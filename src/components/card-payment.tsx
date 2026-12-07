"use client";
import React from "react";
import { CheckCircle2, Clock, CreditCard, HelpCircle, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { useCardCtx } from "~/hooks/use-card-ctx";
import Link from "next/link";
import { usePayStore } from "~/store/pay-store";
import { useCardStore } from "~/store/card-store";
import {
  type CardError,
  type CardRequest,
  type CardTill,
  cancel_card_request,
  card_label,
  card_leg,
  card_request_status,
  cents,
  create_card_request,
  default_counter_name,
  is_final,
  new_card_request_id,
  open_card_requests,
  parse_request,
  register_till,
  till_status,
} from "~/lib/card-terminal";

/**
 * Checkout's Card tender: the customer taps their card on a Tap to Pay phone
 * linked to this counter (docs/card-terminal-payments-backend.md). The POS
 * sends the amount to the ERP, the phone picks it up by itself, and this
 * panel follows the request. An approved, verified charge becomes a CARD leg.
 *
 * Money safety: once a charge is approved it is never dropped. It is added to
 * the sale, or (after a reload, or if the sale was abandoned) offered again
 * from pos_card_request_open until a sale uses it. While a request is open,
 * useCardStore.waiting stops the sale being completed or abandoned.
 */

const POLL_MS = 2000;
const TILL_POLL_MS = 10_000;

const STATE_TEXT: Record<string, string> = {
  PENDING: "Waiting for the card phone to pick it up…",
  CLAIMED: "Ask the customer to tap their card on the phone",
  VERIFYING: "Approved on the phone. Confirming with the bank…",
  UNKNOWN: "Not confirmed yet. Checking with the bank. Don't charge again.",
  DECLINED: "The card was declined.",
  CANCELLED: "The card payment was cancelled.",
  EXPIRED: "No card phone picked it up in time.",
};

const money = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function CardPayment({
  balance,
  customer_name,
  sale_ref,
  on_added,
}: {
  /** What is still owed on this sale. */
  balance: number;
  customer_name: string;
  /** The cart's id (sent as the sale's unique_identifier). */
  sale_ref: string;
  /** Called after an approved card payment was added to the sale. */
  on_added?: () => void;
}) {
  const ctx = useCardCtx();
  const paymentCarts = usePayStore((s) => s.paymentCarts);
  const addItemToPayments = usePayStore((s) => s.addItemToPayments);
  const till_name = useCardStore((s) => s.till_name);
  const set_till_name = useCardStore((s) => s.set_till_name);
  const set_waiting = useCardStore((s) => s.set_waiting);

  const [till, set_till] = React.useState<CardTill | null>(null);
  const [till_error, set_till_error] = React.useState<string | null>(null);
  const [registering, set_registering] = React.useState(false);

  const [request, set_request] = React.useState<CardRequest | null>(null);
  const [leftovers, set_leftovers] = React.useState<CardRequest[]>([]);
  const [amount, set_amount] = React.useState("");
  const [touched, set_touched] = React.useState(false);
  const [error, set_error] = React.useState<string | null>(null);
  const [warning, set_warning] = React.useState<string | null>(null);
  const [sending, set_sending] = React.useState(false);

  const card_legs = React.useMemo(
    () => paymentCarts.filter((c) => c.paymentType === "CARD").flatMap((c) => c.payments),
    [paymentCarts],
  );
  // Already on this sale: never offered or added again.
  const used_requests = React.useMemo(
    () => new Set(paymentCarts.flatMap((c) => c.payments.map((p) => p.card_request_id)).filter(Boolean) as string[]),
    [paymentCarts],
  );

  // Offer the balance until the cashier types their own amount.
  React.useEffect(() => {
    if (!touched) set_amount(balance > 0 ? String(Math.round(balance * 100) / 100) : "");
  }, [balance, touched]);

  // ─── Counter registration and linked-phone status ──────────────────────────
  const refresh_till = React.useCallback(async () => {
    if (!till_name) return;
    try {
      set_till(await till_status(ctx));
      set_till_error(null);
    } catch (e) {
      const err = e as CardError;
      if (err.code === "NOT_REGISTERED") {
        try {
          set_till(await register_till(ctx, till_name));
          set_till_error(null);
        } catch (e2) {
          set_till_error((e2 as Error).message);
        }
      } else set_till_error(err.message);
    }
  }, [ctx, till_name]);

  React.useEffect(() => {
    if (!till_name) return;
    void refresh_till();
    const t = setInterval(() => document.visibilityState === "visible" && void refresh_till(), TILL_POLL_MS);
    return () => clearInterval(t);
  }, [till_name, refresh_till]);

  const register = async (name_raw: string) => {
    const name = name_raw.trim();
    if (!name) return set_till_error("Give this counter a name, e.g. Counter 1.");
    set_registering(true);
    try {
      const t = await register_till(ctx, name);
      set_till(t);
      set_till_name(t.till_name || name);
      set_till_error(null);
    } catch (e) {
      set_till_error((e as Error).message);
    } finally {
      set_registering(false);
    }
  };

  // First use: set the counter up by itself. Settings handles manual setup if it fails.
  const auto_tried = React.useRef(false);
  React.useEffect(() => {
    if (till_name || auto_tried.current) return;
    auto_tried.current = true;
    void register(default_counter_name(ctx));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount
  }, [till_name]);

  // ─── Resume after a reload: open requests and approved-but-unused ones ─────
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // An earlier sale's request: once approved it is offered, never added by itself.
  const resumed_id = React.useRef<string | null>(null);
  const resumed = React.useRef(false);
  React.useEffect(() => {
    if (!till_name || resumed.current) return;
    resumed.current = true;
    const load = (): Promise<void> =>
      open_card_requests(ctx)
        .then((list) => {
          if (!mounted.current) return;
          const open = list.find((r) => !is_final(r.status));
          if (open) {
            resumed_id.current = open.request_id;
            set_request((cur) => cur ?? open);
          }
          set_leftovers(list.filter((r) => r.status === "APPROVED" && !r.used_by_sale));
        })
        // An approved payment must not stay hidden because one request failed.
        .catch(() => new Promise((r) => setTimeout(r, 5000)).then(() => (mounted.current ? load() : undefined)));
    void load();
  }, [till_name, ctx]);

  // ─── Follow the current request ────────────────────────────────────────────
  const request_id = request?.request_id ?? null;
  const request_status = request?.status ?? null;
  const following = request_id !== null && request_status !== null && !is_final(request_status);
  React.useEffect(() => {
    set_waiting(following);
  }, [following, set_waiting]);
  React.useEffect(() => () => set_waiting(false), [set_waiting]);

  React.useEffect(() => {
    if (!request_id || !following) return;
    let stopped = false;
    void (async () => {
      while (!stopped) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (stopped) return;
        try {
          const r = await card_request_status(ctx, request_id);
          if (stopped) return;
          set_request(r);
          set_error(null);
          if (is_final(r.status)) return;
        } catch (e) {
          if (!stopped) set_error((e as Error).message);
        }
      }
    })();
    return () => {
      stopped = true;
    };
  }, [request_id, following, ctx]);

  // Approved and verified: add it to the sale once.
  const use_approved = React.useCallback(
    (r: CardRequest) => {
      if (used_requests.has(r.request_id)) return;
      addItemToPayments(card_leg(r, customer_name), "CARD");
      set_leftovers((l) => l.filter((x) => x.request_id !== r.request_id));
      toast.success(`Card payment of KES ${money(r.amount)} added`);
      on_added?.();
    },
    [used_requests, addItemToPayments, customer_name, on_added],
  );
  React.useEffect(() => {
    if (!request || request.status !== "APPROVED") return;
    if (request.request_id !== resumed_id.current) return use_approved(request);
    resumed_id.current = null;
    set_leftovers((l) => [request, ...l.filter((x) => x.request_id !== request.request_id)]);
    set_request(null);
  }, [request, use_approved]);

  // The phone needs a moment to check in again after a payment.
  const [just_used, set_just_used] = React.useState(false);
  const was_claimed = React.useRef(false);
  React.useEffect(() => {
    if (request_status === "CLAIMED") was_claimed.current = true;
    else if (was_claimed.current && !following) {
      was_claimed.current = false;
      set_just_used(true);
    }
  }, [request_status, following]);
  React.useEffect(() => {
    if (!just_used) return;
    const t = setTimeout(() => {
      void refresh_till().then(() => set_just_used(false));
    }, 15_000);
    return () => clearTimeout(t);
  }, [just_used, refresh_till]);

  // ─── Actions ───────────────────────────────────────────────────────────────
  // The last request the server never answered: sent again under the same id,
  // so a lost reply can't become a second charge.
  const unanswered = React.useRef<{ id: string; amount: number } | null>(null);
  const send = async () => {
    if (sending) return;
    set_error(null);
    set_warning(null);
    const amt = Math.round(Number(amount) * 100) / 100;
    if (!(amt > 0)) return set_error("Enter the amount to charge.");
    if (cents(amt) > cents(balance)) return set_error(`That's more than the balance (KES ${money(balance)}).`);
    if (unanswered.current && cents(unanswered.current.amount) !== cents(amt))
      return set_error(
        `The last request (KES ${money(unanswered.current.amount)}) got no answer. Send that amount again first, so the customer isn't charged twice.`,
      );
    set_sending(true);
    const id = unanswered.current?.id ?? new_card_request_id();
    try {
      const { request: r, warning: w } = await create_card_request(ctx, {
        request_id: id,
        amount: amt,
        sale_ref,
        customer_name: customer_name || undefined,
      });
      unanswered.current = null;
      set_request(r);
      set_warning(w);
      set_touched(false);
    } catch (e) {
      const err = e as CardError;
      // No answer, or an unreadable one: the ERP may have the request.
      unanswered.current = err.code === "NETWORK" || err.code === "NOT_SUPPORTED" ? { id, amount: amt } : null;
      if (err.code === "TILL_BUSY" && err.data) {
        // Another request is still open on this counter: follow that one. It may be
        // an earlier customer's, so its approval is offered, never added by itself.
        const other = parse_request(err.data);
        if (other.request_id !== id) resumed_id.current = other.request_id;
        set_request(other);
        set_warning("This counter already had a card payment open. Showing that one.");
      } else set_error(err.message);
    } finally {
      set_sending(false);
    }
  };

  const cancel = async () => {
    if (!request) return;
    try {
      set_request(await cancel_card_request(ctx, request.request_id, "Cancelled at the POS"));
    } catch (e) {
      set_error((e as Error).message);
    }
  };

  // An UNKNOWN / VERIFYING request, or a cancel the phone hasn't answered, can
  // take minutes. The cashier may go on with another payment: the request is
  // still resolved by the ERP, and if it turns out approved it is offered
  // again here as "Approved card payment not on a sale".
  const set_aside = () => {
    if (!request) return;
    if (
      !window.confirm(
        "Go on without this card payment for now?\n\nDo NOT charge the customer's card again. If the bank confirms it, it will show here as an approved card payment to add to a sale or refund in the ERP.",
      )
    )
      return;
    resumed_id.current = null;
    set_request(null);
    set_warning(null);
    set_error(null);
  };

  const check_now = async () => {
    if (!request) return;
    try {
      set_request(await card_request_status(ctx, request.request_id, true));
      set_error(null);
    } catch (e) {
      set_error((e as Error).message);
    }
  };

  // ─── Render ────────────────────────────────────────────────────────────────
  if (!till_name && registering) {
    return (
      <div className="flex items-center gap-3 rounded-lg border p-4 text-sm">
        <Loader2 className="h-5 w-5 animate-spin" />
        <strong>Setting up card payments…</strong>
      </div>
    );
  }

  if (!till_name) {
    return (
      <div className="space-y-3 rounded-lg border p-4">
        <div className="flex items-center gap-2 font-semibold">
          <CreditCard className="h-5 w-5 text-primary" />
          Set up card payments on this counter
        </div>
        <p className="text-xs text-muted-foreground">
          This is only a name for the card phone to show. The money goes to the card account set in the ERP. Then open{" "}
          <b>Card Terminal</b> on the phone and pick this counter.
        </p>
        <Button asChild variant="secondary"><Link href="/account#card-payments">Open card settings</Link></Button>
        {till_error && <p className="text-sm text-red-600">{till_error}</p>}
      </div>
    );
  }

  const phones = till?.phones ?? [];
  const online = phones.filter((p) => p.online);
  const state = request?.status ?? null;
  const approved = state === "APPROVED";
  // The phone checks in less often while the card screen is open: it is busy, not offline.
  const paying =
    state === "CLAIMED" && phones.some((p) => p.phone_device_id === request?.claimed_by || p.phone_name === request?.claimed_by_name);
  const phone_ok = online.length > 0 || paying || just_used;
  const unchecked = approved && /not verified/i.test(request?.status_reason ?? "");
  const visible_leftovers = leftovers.filter((r) => !used_requests.has(r.request_id));

  return (
    <div className="space-y-5">
      {/* Counter and phone status */}
      <div
        className={`flex items-start gap-3 rounded-xl border p-4 text-base leading-relaxed ${
          phone_ok ? "border-green-200 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-100" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
        }`}
      >
        <span className={`mt-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${phone_ok ? "bg-green-600" : "bg-amber-500"}`} />
        <span className="min-w-0 flex-1 break-words">
          <strong className="mb-1 block">{till?.till_name || till_name}</strong>
          {till_error
            ? till_error
            : !till
              ? "Checking the card phone…"
              : phones.length === 0
                ? "No card phone yet. Open Card Terminal on the phone and pick this counter."
                : paying
                  ? `${request?.claimed_by_name} is taking this payment`
                  : online.length || just_used
                    ? `${(online.length ? online : phones).map((p) => p.phone_name).join(", ")} ready`
                    : `${phones.map((p) => p.phone_name).join(", ")} offline: open Card Terminal on the phone`}
        </span>
      </div>

      {/* Card payments already on this sale */}
      {card_legs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {card_legs.map((l) => (
            <span
              key={String(l.TransID)}
              className="inline-flex items-center gap-1 rounded-full border border-green-300 bg-green-50 px-3 py-1 text-xs text-green-900 dark:bg-green-950 dark:text-green-100"
              title={`Approval code ${l.card_auth_code || "-"} · Transaction ID ${l.card_transaction_id || "-"}`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {card_label(l)} · <strong>KES {money(parseFloat(String(l.TransAmount)) || 0)}</strong>
            </span>
          ))}
        </div>
      )}

      {/* Approved earlier but on no sale: the customer was charged */}
      {visible_leftovers.map((r) => {
        const too_much = cents(r.amount) > cents(balance);
        return (
          <div key={r.request_id} className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            <CreditCard className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="flex-1">
              <p className="font-semibold">Approved card payment not on a sale</p>
              <p>
                KES {money(r.amount)} · {card_label(r)} · {r.created_at ? new Date(r.created_at).toLocaleString() : ""}. The customer was
                charged. Add it to this sale, or have it refunded in the ERP.
              </p>
            </div>
            <Button size="sm" variant="secondary" disabled={too_much} title={too_much ? "More than this sale's balance" : undefined} onClick={() => use_approved(r)}>
              Add to sale
            </Button>
          </div>
        );
      })}

      {!request || is_final(request.status) ? (
        <div className="space-y-3">
          {request && !approved && (
            <div className="flex items-start gap-3 rounded-lg border p-3">
              {state === "EXPIRED" ? <Clock className="h-6 w-6 text-red-600" /> : <XCircle className="h-6 w-6 text-red-600" />}
              <div className="text-sm">
                <p className="font-semibold">{STATE_TEXT[state ?? ""] ?? state}</p>
                <p className="text-muted-foreground">{request.status_reason ?? `KES ${money(request.amount)}`}</p>
              </div>
            </div>
          )}
          {approved && request && (
            <div className="flex items-start gap-3 rounded-lg border border-green-300 p-3">
              <CheckCircle2 className="h-6 w-6 text-green-600" />
              <div className="text-sm">
                <p className="font-semibold">
                  Paid · {card_label(request)} · KES {money(request.amount)}
                </p>
                <p className="text-muted-foreground">Approval code {request.auth_code ?? "-"} · added to the sale</p>
              </div>
            </div>
          )}
          {unchecked && <p className="text-xs text-amber-700">{request?.status_reason}</p>}
          {cents(balance) > 0 ? (
            <>
              <div className="space-y-4">
                <label className="block space-y-2">
                  <span className="text-base font-medium">Amount to charge</span>
                  <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base font-medium text-muted-foreground">KES</span>
                  <Input
                    type="number"
                    inputMode="decimal"
                    className="h-16 rounded-lg pl-16 pr-4 text-right text-3xl font-semibold tabular-nums"
                    value={amount}
                    onChange={(e) => {
                      set_touched(true);
                      set_amount(e.target.value);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && void send()}
                  />
                  </div>
                </label>
                <Button className="h-14 w-full gap-3 rounded-lg text-base font-semibold" disabled={sending || phones.length === 0} onClick={() => void send()}>
                  {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <CreditCard className="h-5 w-5" />}
                  <span>{sending ? "Sending…" : request && !approved ? "Try again" : "Send to card phone"}</span>
                </Button>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">Keep Card Terminal open on the phone to receive the payment.</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing left to pay on this sale.</p>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      ) : (
        <div className={`space-y-3 rounded-lg border p-3 ${state === "UNKNOWN" ? "border-amber-300 bg-amber-50 dark:bg-amber-950" : ""}`}>
          <div className="flex items-start gap-3">
            {state === "UNKNOWN" ? <HelpCircle className="h-6 w-6 text-amber-600" /> : <Loader2 className="h-6 w-6 animate-spin" />}
            <div className="text-sm">
              <p className="font-semibold">
                {request.cancel_requested && state === "CLAIMED" ? "Cancelling on the phone…" : STATE_TEXT[state ?? "PENDING"]}
              </p>
              <p className="tabular-nums text-muted-foreground">
                KES {money(request.amount)}
                {request.claimed_by_name ? ` · on ${request.claimed_by_name}` : ""}
              </p>
            </div>
          </div>
          {warning && <p className="text-xs text-amber-700">{warning}</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            {(state === "PENDING" || (state === "CLAIMED" && !request.cancel_requested)) && (
              <Button variant="outline" size="sm" onClick={() => void cancel()}>
                Cancel
              </Button>
            )}
            {(state === "UNKNOWN" || state === "VERIFYING") && (
              <Button variant="outline" size="sm" onClick={() => void check_now()}>
                Check now
              </Button>
            )}
            {(state === "UNKNOWN" || state === "VERIFYING" || (state === "CLAIMED" && request.cancel_requested)) && (
              <Button variant="ghost" size="sm" onClick={set_aside}>
                Leave it for later
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default CardPayment;
