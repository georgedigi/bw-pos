"use client";
import { ScanBarcodeIcon, Loader2, SearchCodeIcon } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import { useInventory } from "~/hooks/useInventory";
import {
  approve_plain_code,
  fetch_item_details,
  lookup_grading_code,
  release_grading_tag,
} from "~/lib/actions/inventory.actions";
import { createScanQueue } from "~/lib/scan-queue";
import { cartIdForNextItem, useCartStore } from "~/store/cart-store";
import { toast } from "sonner";
import { useAuthStore } from "~/store/auth-store";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogClose,
} from "./ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./ui/tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./ui/card";
import { Label } from "./ui/label";
import { DataTable } from "./data-table";
import {
  calculateCartTotal,
  calculateDiscount,
  generateRandomString,
  paymentColumns,
  tallyTotalAmountPaid,
  removeSpecialCharacters,
} from "~/lib/utils";
import { usePayStore } from "~/store/pay-store";
import { useManualPayments, useMpesaPayments } from "~/hooks/use-payments";
import {
  find_mpesa_by_code,
  initiate_stk_push,
  lookup_stk_payment,
} from "~/lib/actions/pay.actions";
import { useUpdateCart } from "../hooks/use-cart";
import { useRouter } from "next/navigation";
import { useEnhancedInventory } from "~/hawk-tuah/hooks/useEnhancedInventory";
import { Skeleton } from "./ui/skeleton";
import { pdf } from "@react-pdf/renderer";
import EnhancedTransactionReceiptPDF from "~/hawk-tuah/components/enhancedReceiptPdf";
import { isPrinterAvailable, printViaDeviceBridge } from "~/lib/printing/pos-printer";
import { submit_direct_sale_request_enhanced } from "~/hawk-tuah/actions/enhancedSubmission";
import { useEnhancedPaymentCalculations } from "~/hawk-tuah/components/enhancedAmountInput";
import CardPayment from "./card-payment";
import { useCardStore } from "~/store/card-store";
import { has_card_terminal_role } from "~/lib/card-terminal";

const ItemSearchBox = () => {
  const { addItemToPayments, validateAndAddPayment, paymentCarts, clearPaymentCarts } = usePayStore();
  const { inventory } = useInventory();
  const { getItemWithDiscounts } = useEnhancedInventory();
  const { site_url, site_company, account, receipt_info } = useAuthStore.getState();
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const { addItemToCart, currentCart, clearCart, currentCustomer } = useCartStore();
  const { mutate: updateCartMutate } = useUpdateCart();
  const itemSearchRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [searchTerm, setSearchTerm] = useState<string>("");
  const scanBuffer = useRef("");
  const scanQueue = useRef<ReturnType<typeof createScanQueue> | null>(null);
  const scanRevision = useRef(0);
  const addingScannedItem = useRef(false);
  const [pendingScans, setPendingScans] = useState(0);
  // Supervisor approval for a labelled item entered by its stock ID
  const [approvalCode, setApprovalCode] = useState<string | null>(null);
  const [approvalUser, setApprovalUser] = useState("");
  const [approvalPassword, setApprovalPassword] = useState("");
  const [approvalBusy, setApprovalBusy] = useState(false);
  const approvalRequest = useRef<{ cart: string; resolve: (approval: string | null) => void } | null>(null);

  const askApproval = (code: string, cart: string) =>
    new Promise<string | null>((resolve) => {
      approvalRequest.current = { cart, resolve };
      setApprovalUser("");
      setApprovalPassword("");
      setApprovalCode(code);
    });

  const closeApproval = (approval: string | null) => {
    approvalRequest.current?.resolve(approval);
    approvalRequest.current = null;
    setApprovalCode(null);
    setApprovalPassword("");
    itemSearchRef.current?.focus();
  };

  const submitApproval = async () => {
    const request = approvalRequest.current;
    const auth = useAuthStore.getState();
    if (!request || !approvalCode || !auth.site_url || !auth.site_company || !auth.account) return;
    if (!approvalUser.trim() || !approvalPassword) {
      toast.error("Enter the supervisor's user name and password");
      return;
    }
    setApprovalBusy(true);
    const approval = await approve_plain_code(
      auth.site_url, auth.site_company.company_prefix, auth.account.id,
      approvalUser.trim(), approvalPassword, request.cart, approvalCode,
    );
    setApprovalBusy(false);
    if (!approval) {
      toast.error("Not authorized");
      return;
    }
    closeApproval(approval);
  };

  useEffect(() => {
    const queue = createScanQueue(setPendingScans);
    scanQueue.current = queue;
    const unsubscribeCart = useCartStore.subscribe((state, previous) => {
      if (!addingScannedItem.current && state.currentCart?.cart_id !== previous.currentCart?.cart_id) {
        scanRevision.current += 1;
      }
    });
    const unsubscribeAuth = useAuthStore.subscribe((state, previous) => {
      if (state.account !== previous.account || state.site_company !== previous.site_company || state.site_url !== previous.site_url) {
        scanRevision.current += 1;
      }
    });
    return () => {
      scanRevision.current += 1;
      queue.dispose();
      scanQueue.current = null;
      unsubscribeCart();
      unsubscribeAuth();
    };
  }, []);

  // ── Payment data ────────────────────────────────────────────────────────────
  const { manualPayments } = useManualPayments();
  const {
    mpesaPayments,
    loading: loadingMpesaPayments,
    refetch: refetchMpesaPayments,
  } = useMpesaPayments();

  const calculations = useEnhancedPaymentCalculations();
  const total = calculations.finalTotal;
  const totalPaid = tallyTotalAmountPaid(paymentCarts);
  const balance = total - totalPaid;

  // ── Submission state ────────────────────────────────────────────────────────
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Card tender: only for users with the card terminal role. While a card
  // payment is open on the phone the sale can't be submitted or the dialog closed.
  const [cardOn, setCardOn] = useState(false);
  useEffect(() => setCardOn(has_card_terminal_role(localStorage.getItem("roles"))), []);
  const cardWaiting = useCardStore((s) => s.waiting);

  // ── updateCashPayments — mirrors amount-input-box logic exactly ─────────────
  const updateCashPayments = (paymentCart: PaymentCart[], invoiceTotal: number): PaymentCart[] => {
    return paymentCart.map((cart) => {
      if (cart.paymentType?.includes("CASH")) {
        const totalCashPayments = cart.payments.reduce((sum, p) => {
          const amt = typeof p.TransAmount === "string" ? parseFloat(p.TransAmount) : parseFloat(p.TransAmount.toString());
          return sum + (isNaN(amt) ? 0 : amt);
        }, 0);
        const otherPayments = paymentCart.filter((c) => !c.paymentType?.includes("CASH"));
        const totalOtherPayments = otherPayments.reduce((sum, c) => {
          return sum + c.payments.reduce((s, p) => {
            const amt = typeof p.TransAmount === "string" ? parseFloat(p.TransAmount) : parseFloat(p.TransAmount.toString());
            return s + (isNaN(amt) ? 0 : amt);
          }, 0);
        }, 0);
        const newCashAmount = invoiceTotal - totalOtherPayments;
        if (totalCashPayments + totalOtherPayments > invoiceTotal) {
          const overPayment = (totalCashPayments + totalOtherPayments) - invoiceTotal;
          return {
            ...cart,
            payments: [{
              Auto: generateRandomString(6),
              name: generateRandomString(6),
              TransID: `CASH ${generateRandomString(4)}`,
              TransAmount: (newCashAmount > 0 ? newCashAmount : 0).toString(),
              TransTime: new Date().toISOString(),
              Transtype: cart.paymentType,
              balance: overPayment,
            }],
          };
        }
      }
      return cart;
    });
  };

  // ── Mobile-safe PDF print/download ──────────────────────────────────────────
  const triggerReceiptDownload = async (data: SalesReceiptInformation) => {
    const pdfBlob = await pdf(
      <EnhancedTransactionReceiptPDF
        data={data}
        receipt_info={receipt_info!}
        account={account!}
        duplicate={true}
      />
    ).toBlob();

    // Built-in POS thermal printer, if present, prints silently and skips the download.
    if (isPrinterAvailable()) {
      try {
        await printViaDeviceBridge(pdfBlob);
        return;
      } catch (err) {
        console.error("Built-in printer failed, falling back to download:", err);
      }
    }

    const url = URL.createObjectURL(pdfBlob);
    // On mobile open in new tab so the browser's share/print sheet is available
    const newTab = window.open(url, "_blank");
    if (!newTab) {
      // Popup blocked — force download as fallback
      const a = document.createElement("a");
      a.href = url;
      a.download = `receipt-${Date.now()}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  // ── Full invoice submission (mirrors handleProcessInvoice in amount-input-box) ─
  const handleSubmitInvoice = async () => {
    if (isSubmitting) return;
    if (useCardStore.getState().waiting) {
      toast.error("A card payment is still in progress. Wait for it or cancel it in Card.");
      return;
    }
    if (scanQueue.current?.pending) {
      toast.error("Please wait for scanned items to finish adding");
      return;
    }

    // Read fresh from stores — avoids stale closure when called right after
    // validateAndAddPayment updates the Zustand store
    const { paymentCarts: freshCarts } = usePayStore.getState();
    const { currentCart: freshCart, currentCustomer: freshCustomer } = useCartStore.getState();

    if (!freshCart || freshCart.items.length === 0) {
      toast.error("Your cart is empty");
      return;
    }
    const customer = freshCustomer ?? {
      branch_code: "8", br_name: "CASH SALE-POS", branch_ref: "CASH",
      debtor_no: "8", lat: "", lon: "", is_farmer: "0", sales_type: "1", pin: "",
    };
    if (freshCarts.length === 0) {
      toast.error("Please add a payment before submitting");
      return;
    }
    const freshPaid = tallyTotalAmountPaid(freshCarts);
    if (freshPaid < total) {
      toast.error("Insufficient payment — amount paid is less than the total");
      return;
    }

    setIsSubmitting(true);
    const beforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);

    try {
      const payments = updateCashPayments(freshCarts, total);

      const result = await Promise.race([
        submit_direct_sale_request_enhanced(
          site_url!,
          site_company!.company_prefix,
          account!.id,
          account!.user_id,
          freshCart.items,
          customer,
          payments,
          customer.br_name,
          freshCart.cart_id,
          "",
        ),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Request timed out")), 45000)
        ),
      ]);

      if (!result || typeof result !== "object") {
        toast.error("Invalid response from server");
        return;
      }

      const response = result as Record<string, unknown>;

      if ((response.status as string)?.toLowerCase() === "failed") {
        const msg = (response.Message ?? response.reason ?? "Transaction failed") as string;
        if (msg.includes("Unique Identifier already Exist")) {
          toast.error("This cart was already processed. Please start a new cart.");
          clearCart();
          clearPaymentCarts();
        } else {
          toast.error(msg);
        }
        return;
      }

      const isSuccess =
        (response.status as string)?.toLowerCase() === "success" ||
        (response.message as string)?.toLowerCase() === "success" ||
        (response.Message as string)?.toLowerCase() === "success";

      if (isSuccess) {
        toast.success("Invoice processed successfully");
        localStorage.setItem("transaction_history", JSON.stringify(response));

        // Download/open receipt on mobile
        try {
          await triggerReceiptDownload(response as SalesReceiptInformation);
        } catch (printErr) {
          console.error("Receipt error:", printErr);
          toast.info("Invoice saved — reprint from Transactions if needed");
        }

        // Clean up
        clearCart();
        clearPaymentCarts();
        setDialogOpen(false);
      } else {
        const msg = (response.Message ?? response.reason ?? "Transaction failed") as string;
        toast.error(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unexpected error";
      toast.error(msg);
    } finally {
      window.removeEventListener("beforeunload", beforeUnload);
      setIsSubmitting(false);
    }
  };

  // ── Pay-Now dialog state ────────────────────────────────────────────────────
  const [lookupRef, setLookupRef] = useState("");
  const [isLookupLoading, setIsLookupLoading] = useState(false);
  const [stkPhone, setStkPhone] = useState("");
  const [stkLoading, setStkLoading] = useState(false);
  const stkPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [foundTransaction, setFoundTransaction] = useState<Payment | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Manual-payment form state (one form shared across all account tiles)
  const [selectedAccount, setSelectedAccount] = useState<ManualBankPaymentAccount | null>(null);
  const [pName, setPName] = useState("");
  const [txNo, setTxNo] = useState("");
  const [manualAmt, setManualAmt] = useState("");

  const maskPhone = (v: string | number) => {
    const s = String(v);
    return s.length < 7 ? s : `${s.slice(0, 4)}***${s.slice(-3)}`;
  };

  // ── Handlers ────────────────────────────────────────────────────────────────

  // After adding a payment, auto-submit if balance is now covered.
  // Reads fresh from the store to avoid stale closure values.
  const submitIfCovered = () => {
    const { paymentCarts: fresh } = usePayStore.getState();
    const freshPaid = tallyTotalAmountPaid(fresh);
    if (freshPaid >= total) {
      void handleSubmitInvoice();
    } else {
      setDialogOpen(false);
    }
  };

  const handleMpesaRowClick = (rowData: Payment) => {
    validateAndAddPayment({ item: rowData, paymentType: "MPESA", balance });
    submitIfCovered();
  };

  const handleMpesaLookup = async () => {
    setIsLookupLoading(true);
    let toastId: string | number | undefined;
    try {
      const res = await find_mpesa_by_code(
        site_url!,
        lookupRef,
        account?.default_store_name ?? "",
        site_company?.company_prefix ?? "",
        (message) => { toastId = toast.loading(message, { id: toastId }); },
      );
      if (toastId !== undefined) toast.dismiss(toastId);
      if (res.payment_success && res.data?.transaction) {
        const tx = res.data.transaction;
        setFoundTransaction({
          Auto: tx.id,
          name: tx.phone,
          TransID: tx.mpesa_receipt_number,
          TransAmount: tx.amount,
          TransTime: tx.transaction_date,
        });
        setConfirmOpen(true);
      } else if (res.payment_status === "pending") {
        toast.warning("Safaricom has not answered yet. Try the same code again in a minute.");
      } else {
        // already used on a sale, not found, or a till that could not be checked: the server's
        // own message says which, and what to do
        toast.error(res.message || "Transaction not found.", { duration: 10000 });
      }
    } catch {
      if (toastId !== undefined) toast.dismiss(toastId);
      toast.error("Could not reach the server for the lookup. Check the connection and try again.");
    } finally {
      setIsLookupLoading(false);
    }
  };

  const handleStkPush = async () => {
    if (!stkPhone.trim()) { toast.error("Please enter a phone number"); return; }
    setStkLoading(true);
    const reference = `BW${Date.now().toString().slice(-10)}`;
    try {
      const auth = localStorage.getItem("auth-storage");
      const authObj = auth ? JSON.parse(auth) : null;
      const branch = authObj?.state?.account?.default_store_name;
      const res = await initiate_stk_push(site_url!, stkPhone.trim(), balance, reference, "BudgetWear", branch);
      if (!res?.success) { toast.error(res?.message || "STK push failed"); setStkLoading(false); return; }
      toast.success(res.message);
      const checkoutRequestId = res.data.checkout_request_id;
      let elapsed = 0;
      const poll = async () => {
        elapsed += 5000;
        if (elapsed >= 60000) {
          clearInterval(stkPollRef.current!);
          setStkLoading(false);
          toast.error("Payment timed out. Please try manual lookup.");
          return;
        }
        try {
          const lookup = await lookup_stk_payment(site_url!, checkoutRequestId);
          if (lookup?.payment_failed) {
            clearInterval(stkPollRef.current!);
            setStkLoading(false);
            toast.error(lookup.message || "Payment failed or was cancelled.");
            return;
          }
          if (lookup?.payment_success && lookup.data?.transaction) {
            clearInterval(stkPollRef.current!);
            setStkLoading(false);
            const tx = lookup.data.transaction;
            setFoundTransaction({
              Auto: tx.id, name: tx.phone,
              TransID: tx.mpesa_receipt_number,
              TransAmount: tx.amount, TransTime: tx.transaction_date,
            });
            setConfirmOpen(true);
            setStkPhone("");
          }
        } catch { /* keep polling */ }
      };
      stkPollRef.current = setInterval(() => { void poll(); }, 5000);
    } catch {
      toast.error("Failed to initiate STK push");
      setStkLoading(false);
    }
  };

  const handleConfirmTransaction = () => {
    if (!foundTransaction) return;
    validateAndAddPayment({ item: foundTransaction, paymentType: "MPESA", balance });
    setConfirmOpen(false);
    setFoundTransaction(null);
    setLookupRef("");
    setStkPhone("");
    submitIfCovered();
  };

  const handleManualSubmit = () => {
    if (!selectedAccount) return;
    if (!manualAmt.trim() || parseFloat(manualAmt) <= 0) { toast.error("Enter a valid amount"); return; }
    const isCash = selectedAccount.ttp.includes("CASH");
    if (!isCash) {
      if (!txNo.trim()) { toast.error("Enter a transaction number"); return; }
      if (!pName.trim()) { toast.error("Enter the payer's name"); return; }
    }
    validateAndAddPayment({
      item: {
        Auto: txNo,
        name: removeSpecialCharacters(pName || "CASH"),
        TransAmount: manualAmt,
        TransID: txNo || `CASH-${Date.now()}`,
        TransTime: Date.now(),
      },
      paymentType: selectedAccount.ttp,
      balance,
    });
    setPName(""); setTxNo(""); setManualAmt(""); setSelectedAccount(null);
    submitIfCovered();
  };

  // ── Cart / inventory effects (unchanged) ───────────────────────────────────

  const handleUpdateCart = (cart_id: string, newCart: Cart) => {
    updateCartMutate({ cart_id, newCart });
  };

  useEffect(() => {
    if (!site_company || !account) {
      toast.error("Please sign in to access this page.");
      router.replace("/sign-in");
    }
  }, [account, site_company]);

  useEffect(() => {
    if (currentCart) handleUpdateCart(currentCart.cart_id, currentCart);
  }, [currentCart]);

  // One label is one piece: it goes in as its own line of quantity 1, priced
  // and discounted as the item it belongs to. A label already in the cart,
  // already sold or cancelled is refused here; checkout checks all of this
  // again on the server. The lookup also reserves the label for this cart, so
  // once scanned it cannot go into any other cart, at this till or another,
  // until it is taken off this one or the reservation lapses (15 minutes).
  // Returns false when the code is not a label, or the server could not be
  // asked, so the scan carries on as a stock item; "approval" when it is the
  // stock ID of an item that sells by its labels, which a supervisor must approve.
  const addLabel = async (
    code: string,
    revision: number,
    auth: ReturnType<typeof useAuthStore.getState>,
  ): Promise<boolean | "approval"> => {
    const url = auth.site_url!;
    const prefix = auth.site_company!.company_prefix;
    const cartId = cartIdForNextItem();
    const found = await lookup_grading_code(url, prefix, code, cartId);
    const tag = found?.tag;
    if (!tag) return found?.labelled ? "approval" : false;
    const inThisCart = () =>
      useCartStore.getState().currentCart?.items.some((x) => x.item.stock_id === code) ?? false;
    // a reservation this scan took but did not use goes back
    const refuse = (message?: string) => {
      if (tag.reserved === 1 && !inThisCart())
        void release_grading_tag(url, prefix, cartId, code);
      if (message) toast.error(message);
      return true;
    };
    if (revision !== scanRevision.current) return refuse();
    if (tag.voided) {
      if (tag.void_reason === "returned")
        return refuse(`${code} was returned to HQ at the end of its cycle`);
      if (tag.void_reason === "baled") return refuse(`${code} was cleared to bales`);
      return refuse(`${code} was cancelled when its grading order changed; print its label again`);
    }
    if (tag.sold)
      return refuse(`${code} is already sold${tag.sold_receipt ? ` (receipt ${tag.sold_receipt})` : ""}`);
    if (inThisCart()) return refuse(`${code} is already in the cart`);
    if (tag.reserved === 0) return refuse(`${code} is already scanned in another cart`);

    const itemCode = tag.item_code;
    const item = inventory.find((entry) => entry.stock_id === itemCode);
    try {
      const enhancedLookup = getItemWithDiscounts(itemCode);
      const details = await fetch_item_details(
        url, prefix, auth.account!.id, itemCode, item?.kit ?? "0", undefined,
      );
      if (revision !== scanRevision.current) return refuse();
      if (!details) return refuse(`Item not found: ${code}`);
      if (details.quantity_available <= 0) return refuse(`Item is out of stock: ${code}`);
      const enhancedData = await enhancedLookup;
      if (revision !== scanRevision.current) return refuse();
      if (!item && !enhancedData) return refuse(`Couldn't load price for ${code} — please scan again`);
      const base: InventoryItem = item ?? {
        stock_id: itemCode,
        description: enhancedData?.description ?? itemCode,
        rate: enhancedData?.rate ?? "0",
        kit: enhancedData?.kit ?? "0",
        units: enhancedData?.units ?? "",
        mb_flag: enhancedData?.mb_flag ?? "",
        branch_name: enhancedData?.branch_name ?? "",
        pulldown: "",
        item: itemCode,
        price: enhancedData?.price ?? details.price.toString(),
        selling_price: enhancedData?.price ?? details.price.toString(),
        balance: details.quantity_available.toString(),
      };
      addingScannedItem.current = true;
      try {
        addItemToCart({
          __typename: "direct_sales",
          user: "current_user",
          max_quantity: 1,
          // the line carries the label through to checkout, which sells it as its item
          item: { ...base, stock_id: code },
          details: {
            ...details,
            quantity_available: 1,
            ...(enhancedData
              ? { price: enhancedData.has_discount ? enhancedData.discounted_price : parseFloat(enhancedData.price) }
              : {}),
          },
          quantity: 1,
          discount: "0.00",
          // null when the item has no price list entry, as for a scanned stock item
          enhanced_item: enhancedData as DirectSales["enhanced_item"],
        });
      } finally {
        addingScannedItem.current = false;
      }
    } catch (lookupError) {
      console.error("Stock lookup failed:", lookupError);
      return refuse(`Couldn't check stock for ${code} — please scan again`);
    }
    return true;
  };

  const submitScan = () => {
    const code = scanBuffer.current.trim();
    if (!code || !scanQueue.current) return;
    if (isSubmitting) {
      toast.error("Please wait for the sale to finish");
      return;
    }

    // Consume synchronously: Enter/Tab or a repeated terminator cannot enqueue
    // the same buffer twice. Never clear a later scan when this request finishes.
    scanBuffer.current = "";
    setSearchTerm("");
    itemSearchRef.current?.focus();
    const revision = scanRevision.current;
    const auth = useAuthStore.getState();
    const item = inventory.find((entry) => entry.stock_id === code);

    scanQueue.current.enqueue(async () => {
      if (revision !== scanRevision.current) return;
      try {
        if (!auth.site_url || !auth.site_company || !auth.account) {
          throw new Error("Please sign in before scanning items");
        }
        // Every code is checked: a label goes in as a label, and the stock ID
        // of a labelled item (some do not end in a number) needs a supervisor.
        const asLabel = await addLabel(code, revision, auth);
        if (asLabel === true) return;
        let tagApproval = "";
        if (asLabel === "approval") {
          if (revision !== scanRevision.current) return;
          const stockId = item?.stock_id ?? code;
          if (useCartStore.getState().currentCart?.items.some((x) => x.item.stock_id === stockId)) {
            toast.error(`${code} is already in the cart. Scan the label on the piece; a stock ID sells one piece per sale`);
            return;
          }
          const approval = await askApproval(code, cartIdForNextItem());
          if (revision !== scanRevision.current) return;
          if (!approval) {
            toast.error(`${code} was not added. Scan the label on the piece, or ask a supervisor to approve it`);
            return;
          }
          tagApproval = approval;
        }
        // Price and discount are looked up alongside the stock check, not after
        // it, so the live discount lookup adds no wait to the scan.
        const enhancedLookup = getItemWithDiscounts(code);
        // Stock decisions must use this scan's server response, never a cached
        // zero or an offline catalogue fallback after a failed request.
        const details = await fetch_item_details(
          auth.site_url, auth.site_company.company_prefix, auth.account.id,
          code, item?.kit ?? "0", undefined,
        );
        if (revision !== scanRevision.current) return;
        if (!details) { toast.error(`Item not found: ${code}`); return; }
        if (details.quantity_available <= 0) {
          toast.error(`Item is out of stock: ${code}`);
          return;
        }
        const enhancedData = await enhancedLookup;
        if (revision !== scanRevision.current) return;
        // No catalogue entry and no price record: the line would show only the
        // code and ring up at full price with its discount missing. Refuse it so
        // the cashier rescans instead of selling at the wrong price.
        if (!item && !enhancedData) {
          toast.error(`Couldn't load price for ${code} — please scan again`);
          return;
        }
        const fallbackItem: InventoryItem = {
          stock_id: code,
          description: enhancedData?.description ?? code,
          rate: enhancedData?.rate ?? "0",
          kit: enhancedData?.kit ?? "0",
          units: enhancedData?.units ?? "",
          mb_flag: enhancedData?.mb_flag ?? "",
          branch_name: enhancedData?.branch_name ?? "",
          pulldown: "",
          item: code,
          price: enhancedData?.price ?? details.price.toString(),
          selling_price: enhancedData?.price ?? details.price.toString(),
          balance: details.quantity_available.toString(),
        };
        addingScannedItem.current = true;
        try {
          addItemToCart({
            __typename: "direct_sales",
            user: "current_user",
            // an approved stock ID sells one piece
            max_quantity: tagApproval ? 1 : details.quantity_available,
            ...(tagApproval ? { tag_approval: tagApproval } : {}),
            item: item ?? fallbackItem,
            details: enhancedData ? {
              ...details,
              price: enhancedData.has_discount ? enhancedData.discounted_price : parseFloat(enhancedData.price),
            } : details,
            quantity: 1,
            discount: "0.00",
            enhanced_item: enhancedData,
          });
        } finally {
          addingScannedItem.current = false;
        }
      } catch (lookupError) {
        if (revision !== scanRevision.current) return;
        console.error("Stock lookup failed:", lookupError);
        toast.error(`Couldn't check stock for ${code} — please scan again`);
      }
    });
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F1") { itemSearchRef.current?.focus(); event.preventDefault(); }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <form className="ml-auto flex-1 sm:flex-initial" onSubmit={(e) => e.preventDefault()}>
      <div className="relative flex items-center gap-2">
        <ScanBarcodeIcon className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          ref={itemSearchRef}
          name="item-search"
          autoFocus
          type="search"
          placeholder="Scan barcode or enter code"
          aria-label="Item barcode"
          className="pl-8 sm:w-[300px] md:w-full"
          value={searchTerm}
          onChange={(e) => {
            const value = e.target.value.toUpperCase();
            scanBuffer.current = value;
            setSearchTerm(value);
          }}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && (e.key === "Enter" || (e.key === "Tab" && scanBuffer.current.trim()))) {
              e.preventDefault();
              submitScan();
            }
          }}
        />

        <Button type="button" onClick={submitScan} disabled={isSubmitting}>Add</Button>

        {/* ── Supervisor approval: labelled item entered by its stock ID ── */}
        <Dialog open={approvalCode !== null} onOpenChange={(open) => { if (!open && !approvalBusy) closeApproval(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Supervisor approval needed</DialogTitle>
              <DialogDescription>
                {approvalCode} sells by the label on the piece. Scan the label, or have a supervisor
                approve selling one piece by its stock ID.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>Supervisor user name</Label>
                <Input
                  value={approvalUser}
                  autoComplete="off"
                  onChange={(e) => setApprovalUser(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Password</Label>
                <Input
                  type="password"
                  value={approvalPassword}
                  autoComplete="new-password"
                  onChange={(e) => setApprovalPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submitApproval(); } }}
                />
              </div>
            </div>
            <DialogFooter className="flex-row gap-2">
              <Button type="button" variant="secondary" className="flex-1" disabled={approvalBusy} onClick={() => closeApproval(null)}>
                Cancel
              </Button>
              <Button type="button" className="flex-1" disabled={approvalBusy} onClick={() => void submitApproval()}>
                {approvalBusy ? "Checking…" : "Approve"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {pendingScans > 0 && (
          <span role="status" className="text-sm text-muted-foreground">
            Checking {pendingScans} item{pendingScans === 1 ? "" : "s"}…
          </span>
        )}

        {/* ── Pay Now — only visible on small screens ── */}
        <Dialog
          open={dialogOpen}
          onOpenChange={(open) => {
            if (!open && useCardStore.getState().waiting) {
              toast.warning("A card payment is in progress. Wait for it or cancel it first.");
              return;
            }
            if (!open) {
              if (stkPollRef.current) clearInterval(stkPollRef.current);
              setStkLoading(false); setStkPhone(""); setLookupRef("");
              setSelectedAccount(null);
            }
            setDialogOpen(open);
          }}
        >
          <DialogTrigger asChild className="flex md:hidden">
            <Button variant="default">Pay Now</Button>
          </DialogTrigger>

          <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Payment</DialogTitle>
              <DialogDescription>
                Select mode of payment and enter the payment details.
              </DialogDescription>
            </DialogHeader>

            {/* ── Top-level tabs: Mpesa | Accounts ── */}
            <Tabs defaultValue="mpesa" className="flex min-h-0 flex-1 flex-col">
              <TabsList className={`grid w-full ${cardOn ? "grid-cols-3" : "grid-cols-2"}`}>
                <TabsTrigger value="mpesa">Mpesa</TabsTrigger>
                {cardOn && <TabsTrigger value="card">Card</TabsTrigger>}
                <TabsTrigger value="accounts">Accounts</TabsTrigger>
              </TabsList>

              {/* ════ CARD TAB ════ */}
              {cardOn && (
                <TabsContent value="card" forceMount className="mt-2 min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden">
                  <CardPayment
                    balance={Math.max(0, Math.round(balance * 100) / 100)}
                    customer_name={currentCustomer?.br_name ?? "CASH SALE-POS"}
                    sale_ref={currentCart?.cart_id ?? ""}
                    on_added={submitIfCovered}
                  />
                </TabsContent>
              )}

              {/* ════ MPESA TAB ════ */}
              <TabsContent value="mpesa" className="mt-2 min-h-0 flex-1 overflow-y-auto">
                <Tabs defaultValue="all">
                  <TabsList className="w-full">
                    <TabsTrigger value="all" className="flex-1">All</TabsTrigger>
                    <TabsTrigger value="lookup" className="flex-1">Lookup</TabsTrigger>
                    <TabsTrigger value="stk" className="flex-1">STK Push</TabsTrigger>
                  </TabsList>

                  {/* All — live M-Pesa payments list */}
                  <TabsContent value="all">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardDescription>
                          Search by amount or name to find an incoming M-Pesa payment
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="no-scrollbar max-h-[220px] overflow-y-auto">
                        {loadingMpesaPayments ? (
                          <div className="space-y-2">
                            <Skeleton className="h-8 w-full rounded" />
                            <Skeleton className="h-6 w-3/4 rounded" />
                            <Skeleton className="h-6 w-1/2 rounded" />
                          </div>
                        ) : (
                          <DataTable
                            columns={paymentColumns}
                            filCol="TransAmount"
                            data={mpesaPayments}
                            onRowClick={handleMpesaRowClick}
                            onRefetch={refetchMpesaPayments}
                          />
                        )}
                      </CardContent>
                    </Card>
                  </TabsContent>

                  {/* Lookup by M-Pesa reference */}
                  <TabsContent value="lookup">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardDescription>
                          Enter the M-Pesa reference (e.g. QHJ4XXXXXX) to confirm payment
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3 pt-1">
                        <Label>Reference Number</Label>
                        <Input
                          placeholder="M-Pesa reference"
                          value={lookupRef}
                          onChange={(e) => setLookupRef(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && lookupRef.trim()) void handleMpesaLookup();
                          }}
                        />
                        <div className="flex justify-end">
                          <Button
                            disabled={!lookupRef.trim() || isLookupLoading}
                            onClick={() => void handleMpesaLookup()}
                          >
                            {isLookupLoading ? (
                              <><span className="mr-1">Looking</span><Loader2 className="h-4 w-4 animate-spin" /></>
                            ) : (
                              <><SearchCodeIcon className="mr-1 h-4 w-4" />Lookup</>
                            )}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  {/* STK Push */}
                  <TabsContent value="stk">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardDescription>
                          Send a payment prompt directly to the customer&apos;s phone
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3 pt-1">
                        <Label>Phone Number</Label>
                        <Input
                          placeholder="07XXXXXXXX"
                          inputMode="tel"
                          value={stkPhone}
                          onChange={(e) => setStkPhone(e.target.value)}
                          disabled={stkLoading}
                        />
                        <Label>Amount (KES)</Label>
                        <Input value={balance > 0 ? balance : ""} disabled />
                        <div className="flex justify-end">
                          <Button
                            disabled={!stkPhone.trim() || stkLoading}
                            onClick={() => void handleStkPush()}
                          >
                            {stkLoading ? (
                              <><Loader2 className="mr-1 h-4 w-4 animate-spin" />Waiting…</>
                            ) : (
                              "Send STK Push"
                            )}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>
                </Tabs>
              </TabsContent>

              {/* ════ ACCOUNTS TAB ════ */}
              <TabsContent value="accounts" className="mt-2 min-h-0 flex-1 overflow-y-auto">
                {selectedAccount === null ? (
                  /* Account picker */
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    {manualPayments.length === 0 && (
                      <p className="col-span-2 text-center text-sm text-muted-foreground">
                        No payment accounts configured.
                      </p>
                    )}
                    {manualPayments.map((acc, i) => (
                      <Card
                        key={i}
                        className="cursor-pointer hover:bg-accent"
                        onClick={() => {
                          setSelectedAccount(acc);
                          setManualAmt(balance > 0 ? String(balance) : "");
                        }}
                      >
                        <CardHeader className="p-3 text-center">
                          <p className="text-sm font-medium">{acc.bank_account_name}</p>
                        </CardHeader>
                      </Card>
                    ))}
                  </div>
                ) : (
                  /* Payment entry form */
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">{selectedAccount.bank_account_name}</CardTitle>
                      <CardDescription>
                        Enter payment details for this transaction
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {!selectedAccount.ttp.includes("CASH") && (
                        <>
                          <Label>Paid By</Label>
                          <Input
                            placeholder="Payer name"
                            value={pName}
                            onChange={(e) => setPName(e.target.value)}
                          />
                          <Label>Transaction Number</Label>
                          <Input
                            placeholder="Reference / transaction ID"
                            value={txNo}
                            onChange={(e) => setTxNo(e.target.value)}
                          />
                        </>
                      )}
                      <Label>Amount (KES)</Label>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        value={manualAmt}
                        onChange={(e) => setManualAmt(e.target.value)}
                      />
                      <div className="flex gap-2 pt-1">
                        <Button
                          variant="outline"
                          className="flex-1"
                          onClick={() => {
                            setSelectedAccount(null);
                            setPName(""); setTxNo(""); setManualAmt("");
                          }}
                        >
                          ← Back
                        </Button>
                        <Button className="flex-1" onClick={handleManualSubmit}>
                          Add Payment
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </TabsContent>
            </Tabs>

            {/* ── Sticky submit button ── */}
            <div className="border-t pt-3">
              <Button
                className="w-full"
                disabled={isSubmitting || cardWaiting || paymentCarts.length === 0 || totalPaid < total}
                onClick={() => void handleSubmitInvoice()}
              >
                {isSubmitting ? (
                  <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Processing…</>
                ) : cardWaiting ? (
                  "Waiting for card payment…"
                ) : totalPaid >= total && paymentCarts.length > 0 ? (
                  "Process Payment"
                ) : (
                  `Balance: KES ${balance > 0 ? balance.toFixed(2) : "0.00"}`
                )}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* ── Confirm found transaction ── */}
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Transaction Found</DialogTitle>
              <DialogDescription>Proceed with this M-Pesa payment?</DialogDescription>
            </DialogHeader>
            {foundTransaction && (
              <div className="space-y-2 rounded-md border p-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Phone / Name</span>
                  <span className="font-medium">{maskPhone(foundTransaction.name)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount</span>
                  <span className="font-medium">KES {foundTransaction.TransAmount}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">M-Pesa Ref</span>
                  <span className="font-mono font-medium">{foundTransaction.TransID}</span>
                </div>
              </div>
            )}
            <DialogFooter className="flex-row gap-2">
              <DialogClose asChild>
                <Button variant="secondary" className="flex-1">No</Button>
              </DialogClose>
              <Button className="flex-1" onClick={handleConfirmTransaction}>Yes</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </form>
  );
};

export default ItemSearchBox;
