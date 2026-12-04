import axios from "axios";

/**
 * Card payments taken on a linked Tap to Pay phone ("Card Terminal"), per
 * docs/card-terminal-payments-backend.md. The POS creates a request, the
 * phone picks it up, charges the card and reports back; the POS follows the
 * request by polling the ERP. The POS and the phone never talk directly.
 */

/** Role key from `tp=roles` that shows the Card tender at this POS. */
export const CARD_TERMINAL_ROLE = "mPosCardTerminal";

/** `roles` is the JSON string kept in localStorage at sign-in. */
export function has_card_terminal_role(roles: string | null | undefined): boolean {
  if (!roles) return false;
  try {
    const list: unknown = JSON.parse(roles);
    return Array.isArray(list) && list.includes(CARD_TERMINAL_ROLE);
  } catch {
    return false;
  }
}

export type CardRequestStatus =
  | "PENDING"
  | "CLAIMED"
  | "VERIFYING"
  | "APPROVED"
  | "DECLINED"
  | "CANCELLED"
  | "EXPIRED"
  | "UNKNOWN";

export type CardRequest = {
  request_id: string;
  till_id: number;
  till_name: string;
  loc_code: string;
  amount: number;
  currency: string;
  reference: string;
  customer_name: string | null;
  status: CardRequestStatus;
  status_reason: string | null;
  cancel_requested: boolean;
  claimed_by: string | null;
  claimed_by_name: string | null;
  transaction_id: string | null;
  auth_code: string | null;
  card_scheme: string | null;
  card_masked: string | null;
  verified: boolean;
  used_by_sale: string | null;
  created_at: string;
  updated_at: string;
};

export type CardPhone = {
  phone_device_id: string;
  phone_name: string;
  user_name: string | null;
  last_seen_at: string | null;
  online: boolean;
};

export type CardTill = {
  till_id: number;
  till_name: string;
  loc_code: string;
  phones: CardPhone[];
};

/** Statuses after which the request never changes again. */
export const FINAL_STATUSES: CardRequestStatus[] = ["APPROVED", "DECLINED", "CANCELLED", "EXPIRED"];
export const is_final = (s: CardRequestStatus) => FINAL_STATUSES.includes(s);

/** A failed card call; `code` is the server's error_code ("NETWORK" when there was no answer). */
export class CardError extends Error {
  constructor(
    message: string,
    public code: string,
    public data?: unknown,
  ) {
    super(message);
  }
}

export type CardCtx = {
  url: string;
  prefix: string;
  user_id: string;
  username: string;
  store: string;
};

const DEVICE_KEY = "bw-pos.device-id";

/** Stable id for this browser: the "counter" the card phone serves. */
export function get_device_id(): string {
  if (typeof window === "undefined") return "";
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    const rand =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
        : Math.random().toString(36).slice(2, 18);
    id = `pos-web-${rand}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

const truthy = (v: unknown) => v === true || v === 1 || v === "1" || String(v).toLowerCase() === "true";

/**
 * An APPROVED the ERP hasn't verified with the gateway yet is shown as
 * VERIFYING: it is neither usable nor final, so the till never offers to
 * charge again while it is being checked.
 */
export function parse_request(raw: unknown): CardRequest {
  const r = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v as string));
  const verified = truthy(r.verified);
  let status = String((r.status as string) ?? "UNKNOWN").toUpperCase() as CardRequestStatus;
  if (status === "APPROVED" && !verified) status = "VERIFYING";
  return {
    request_id: String((r.request_id as string) ?? ""),
    till_id: Number(r.till_id) || 0,
    till_name: String((r.till_name as string) ?? ""),
    loc_code: String((r.loc_code as string) ?? ""),
    amount: Number(r.amount) || 0,
    currency: String((r.currency as string) ?? "KES"),
    reference: String((r.reference as string) ?? ""),
    customer_name: str(r.customer_name),
    status,
    status_reason: str(r.status_reason),
    cancel_requested: truthy(r.cancel_requested),
    claimed_by: str(r.claimed_by),
    claimed_by_name: str(r.claimed_by_name),
    transaction_id: str(r.transaction_id),
    auth_code: str(r.auth_code),
    card_scheme: str(r.card_scheme),
    card_masked: str(r.card_masked),
    verified,
    used_by_sale: str(r.used_by_sale),
    created_at: String((r.created_at as string) ?? ""),
    updated_at: String((r.updated_at as string) ?? ""),
  };
}

function parse_till(raw: unknown): CardTill {
  const t = (raw ?? {}) as Record<string, unknown>;
  const phones = Array.isArray(t.phones) ? (t.phones as unknown[]) : [];
  return {
    till_id: Number(t.till_id) || 0,
    till_name: String((t.till_name as string) ?? ""),
    loc_code: String((t.loc_code as string) ?? ""),
    phones: phones.map((p) => {
      const x = (p ?? {}) as Record<string, unknown>;
      return {
        phone_device_id: String((x.phone_device_id as string) ?? ""),
        phone_name: String((x.phone_name as string) ?? "Card phone"),
        user_name: x.user_name ? String(x.user_name as string) : null,
        last_seen_at: x.last_seen_at ? String(x.last_seen_at as string) : null,
        online: truthy(x.online),
      };
    }),
  };
}

async function call<T>(
  ctx: CardCtx,
  tp: string,
  fields: Record<string, string | number | undefined>,
  fallback: string,
): Promise<{ data: T; message: string | null }> {
  if (!ctx.url) throw new CardError("Sign in again to take card payments.", "NO_SESSION");
  const form = new FormData();
  form.append("tp", tp);
  form.append("cp", ctx.prefix);
  form.append("id", ctx.user_id);
  form.append("uname", ctx.username);
  form.append("store", ctx.store);
  form.append("device_id", get_device_id());
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== "") form.append(k, String(v));
  }
  let body: unknown;
  try {
    const res = await axios.postForm(`${ctx.url}process.php`, form, { timeout: 20_000, validateStatus: () => true });
    body = res.data;
  } catch {
    throw new CardError("No connection to the server. Check your internet and try again.", "NETWORK");
  }
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const status = String((b.status as string) ?? "").toUpperCase();
  const message = typeof b.message === "string" && b.message.trim() ? b.message : null;
  if (status === "SUCCESS") return { data: b.data as T, message };
  if (status === "FAILED" || status === "ERROR") {
    throw new CardError(message ?? fallback, String((b.error_code as string) ?? "ERROR"), b.data);
  }
  // Older servers answer unknown actions with "" or HTML.
  throw new CardError("The server doesn't support card terminal payments yet.", "NOT_SUPPORTED");
}

/** This counter's name when nobody chose one; only tells the phone who is asking. */
export const default_counter_name = (ctx: CardCtx) => `POS ${ctx.username}`.trim().slice(0, 60);

export async function register_till(ctx: CardCtx, till_name: string): Promise<CardTill> {
  const r = await call<unknown>(ctx, "pos_card_till_register", { till_name }, "Could not set up card payments on this counter.");
  return parse_till(r.data);
}

export async function till_status(ctx: CardCtx): Promise<CardTill> {
  const r = await call<unknown>(ctx, "pos_card_till_status", {}, "Could not check the card phone.");
  return parse_till(r.data);
}

/** Stops a phone receiving this counter's payments. Returns the counter with the phones left. */
export async function unlink_phone(ctx: CardCtx, phone_device_id: string): Promise<CardTill> {
  try {
    const r = await call<unknown>(ctx, "pos_card_phone_unlink", { phone_device_id }, "Could not unlink the phone.");
    return parse_till(r.data);
  } catch (e) {
    if (e instanceof CardError && e.code === "NOT_SUPPORTED")
      throw new CardError("The ERP can't unlink a phone from the POS yet. On the phone, use Card Terminal → Unlink this phone.", e.code);
    throw e;
  }
}

export async function create_card_request(
  ctx: CardCtx,
  req: { request_id: string; amount: number; sale_ref: string; customer_name?: string; currency?: string },
): Promise<{ request: CardRequest; warning: string | null }> {
  const r = await call<unknown>(
    ctx,
    "pos_card_request_create",
    {
      request_id: req.request_id,
      amount: req.amount.toFixed(2),
      currency: req.currency ?? "KES",
      sale_ref: req.sale_ref,
      customer_name: req.customer_name,
    },
    "Could not send the payment to the card phone.",
  );
  return { request: parse_request(r.data), warning: r.message };
}

export async function card_request_status(ctx: CardCtx, request_id: string, refresh = false): Promise<CardRequest> {
  const r = await call<unknown>(
    ctx,
    "pos_card_request_status",
    { request_id, refresh: refresh ? 1 : undefined },
    "Could not check the card payment.",
  );
  return parse_request(r.data);
}

export async function cancel_card_request(ctx: CardCtx, request_id: string, reason?: string): Promise<CardRequest> {
  const r = await call<unknown>(ctx, "pos_card_request_cancel", { request_id, reason }, "Could not cancel the card payment.");
  return parse_request(r.data);
}

/** Requests of this till that still need the POS (open ones, and approved ones no sale used yet). */
export async function open_card_requests(ctx: CardCtx): Promise<CardRequest[]> {
  const r = await call<{ requests?: unknown[] }>(ctx, "pos_card_request_open", {}, "Could not load card payments.");
  return Array.isArray(r.data?.requests) ? r.data.requests.map(parse_request) : [];
}

/** A new id per card request (8-64 chars of A-Z a-z 0-9 . _ : -). */
export function new_card_request_id() {
  return `pc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Amount in whole cents, so 0.1 + 0.2 compares like money. */
export const cents = (n: number) => Math.round((Number(n) || 0) * 100);

/** The pospayments CARD leg for an approved, verified request. */
export function card_leg(r: CardRequest, customer_name: string): Payment {
  const now = new Date();
  const p2 = (n: number) => String(n).padStart(2, "0");
  const id = r.transaction_id ?? r.reference;
  return {
    name: customer_name || "Card",
    TransID: id,
    TransAmount: r.amount.toFixed(2),
    Auto: id,
    TransTime: `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`,
    MSISDN: "",
    p: "",
    Cheque: "",
    card_request_id: r.request_id,
    card_transaction_id: r.transaction_id ?? "",
    card_reference: r.reference,
    card_scheme: r.card_scheme ?? "",
    card_masked: r.card_masked ?? "",
    card_auth_code: r.auth_code ?? "",
  };
}

/** "VISA ••••1234", or "Card". */
export function card_label(r: { card_scheme?: string | null; card_masked?: string | null }) {
  const last4 = (r.card_masked ?? "").replace(/[^0-9]/g, "").slice(-4);
  return [r.card_scheme, last4 ? `••••${last4}` : null].filter(Boolean).join(" ") || "Card";
}

/** Receipt line under a CARD payment: "VISA ****1234 · Auth 123456". Empty for other payments. */
export function card_receipt_line(p: Payment): string {
  if (String(p.Transtype ?? "").toUpperCase() !== "CARD") return "";
  const last4 = String(p.card_masked ?? "").replace(/\D/g, "").slice(-4);
  return [p.card_scheme, last4 && `****${last4}`, p.card_auth_code && `Auth ${p.card_auth_code}`].filter(Boolean).join(" · ");
}
