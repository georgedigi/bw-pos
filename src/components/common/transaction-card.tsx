"use client";
import React, { useState } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import {
  CheckCheckIcon,
  CopyIcon,
  InfoIcon,
  PrinterIcon,
  ShoppingBasketIcon,
  Timer,
  XIcon,
} from "lucide-react";
import { ScrollArea } from "~/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";
import { cn, transformArrayToCart } from "~/lib/utils";
import { useCartStore } from "~/store/cart-store";
import { getCart, setCart } from "~/utils/indexeddb";
import { toast } from "sonner";
import { useRouter, useSearchParams } from "next/navigation";
import { pdf } from "@react-pdf/renderer";
import TransactionReceiptPDF from "../thermal-receipt";
import { useAuthStore } from "~/store/auth-store";
import { TrashIcon } from "@radix-ui/react-icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import {
  remove_held_cart_item,
  submit_authorization_request,
  submit_clear_cart_request,
} from "~/lib/actions/user.actions";
import { Label } from "@radix-ui/react-label";
import { Input } from "../ui/input";
import { set } from "date-fns";
import { Checkbox } from "../ui/checkbox";
import EnhancedTransactionReceiptPDF from "~/hawk-tuah/components/enhancedReceiptPdf";

// Transform TransactionReportItem to SalesReceiptInformation format
const transformToReceiptFormat = (trans: TransactionReportItem): SalesReceiptInformation => {
  return {
    "0": {
      id: trans.id,
      rcp_no: trans.rcp_no,
      ptype: trans.ptype,
      ptotal: trans.ptotal,
      payments: trans.payments,
      pitems: trans.pitems,
      cp: trans.cp || "0_",
      uname: trans.uname,
      uid: trans.uid,
      pdate: trans.pdate,
      print: trans.print || "1",
      customername: trans.customername,
      customerid: trans.customerid,
      booking: trans.booking || "1",
      dispatch: trans.dispatch || "0",
      salepersonId: trans.salepersonId || "0",
      salepersonName: trans.salepersonName || "",
      unique_identifier: trans.unique_identifier,
      cycle_id: trans.cycle_id,
      branch_code: trans.branch_code,
      shift_no: trans.shift_no,
      vat_amount: trans.vat_amount,
      pin: trans.pin || "-",
      offline: trans.offline || "0",
      trans_time: trans.trans_time,
      discount_summary: trans.discount_summary,
      status: trans.status || "1",
      branch_name: trans.branch_name
    },
    message: "Success",
    invNo: trans.rcp_no,
    delNo: trans.rcp_no,
    vat: parseFloat(trans.vat_amount || "0"),
    ttpAuto: null,
    weight: 0,
    posSaleInsertId: parseInt(trans.id),
    qrCode: "",
    qrDate: "",
    controlCode: "",
    middlewareInvoiceNumber: ""
  };
};

interface TransactionCardProps {
  data: TransactionReportItem;
  status?: "Completed" | "Held";
  onRefresh: () => void;
  // A cart held, reopened and held again has a card for each hold. Only the
  // newest one is the cart as it stands: items are removed there, and only it
  // decides which lines come back on reopen. Older cards open as before.
  isLatest?: boolean;
  // onPrint: (data: TransactionReportItem) => void;
}
const TransactionCard = ({ data, status, onRefresh, isLatest = true }: TransactionCardProps) => {
  const { currentCart } = useCartStore();
  const { site_url, site_company, receipt_info, account } = useAuthStore();
  const router = useRouter();
  const [action, setAction] = useState<string>("");
  const [username, setUsername] = useState<string>("");
  const [authPass, setAuthPass] = useState<string>("");
  const [authorizationDialogOpen, setAuthorizationDialogOpen] =
    useState<boolean>(false);
  const [authorized, setAuthorized] = useState<boolean>(false);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  // one line of a held cart being removed: a second person signs in for it
  const [removeLine, setRemoveLine] = useState<{ index: number; code: string; name: string } | null>(null);
  const [removeUser, setRemoveUser] = useState<string>("");
  const [removePass, setRemovePass] = useState<string>("");
  const [removeBusy, setRemoveBusy] = useState<boolean>(false);

  const toggleItemSelection = (itemId: string) => {
    if (selectedItems.includes(itemId)) {
      setSelectedItems(selectedItems.filter((id) => id !== itemId));
    } else {
      setSelectedItems([...selectedItems, itemId]);
    }
  };

  const searchParams = useSearchParams();
  const items: TransactionInvItem[] =
    data.pitems.length > 0 ? JSON.parse(data.pitems) : [];

  // console.log("payments", data.payments);
  const payments: Payment[] =
    data.payments && data.payments.length > 0 ? JSON.parse(data.payments) : [];
  const handleCopy = async () => {
    console.log(`cart_${data.unique_identifier}`);

    const loadCart = await getCart(`${data.unique_identifier}`);

    console.log("loadCart", loadCart);
    console.log("data", data);
    console.log("currentCart", currentCart);

    try {
      // check if currentCart is null only then set it to the loaded cart
      if (currentCart !== null) {
        console.log("current cart ", currentCart);
        toast.error("Clear current cart instance");
        router.push("/");
      } else if (!loadCart) {
        const newCart = transformArrayToCart(data);
        const neededItems = newCart.items.filter(
          (x) => !selectedItems.includes(x.item.stock_id),
        );
        if (neededItems.length > 0) {
          const updatedCrt = {
            items: neededItems,
          };
          localStorage.setItem("cart", JSON.stringify(updatedCrt));
          // useCartStore.setState({ currentCart: updatedCrt });
          router.push("/");
        } else {
          localStorage.setItem("cart", JSON.stringify(newCart));
          // useCartStore.setState({ currentCart: newCart });
          router.push("/");
        }
      } else {
        const neededItems = loadCart.items.filter(
          (x) => !selectedItems.includes(x.item.stock_id),
        );
        if (neededItems.length > 0) {
          const updatedCrt = {
            // cart_id: loadCart.cart_id,
            items: neededItems,
          };
          localStorage.setItem("cart", JSON.stringify(updatedCrt));
          // useCartStore.setState({ currentCart: updatedCrt });
          router.push("/");
        } else {
          localStorage.setItem("cart", JSON.stringify(loadCart));
          // useCartStore.setState({ currentCart: loadCart });
          router.push("/");
        }
      }
    } catch (error) {
      console.error("Failed to load cart:", error);
      toast.error("Failed to load cart");
    }

    // redirect to POS
  };
  // const handleReOpen = async () => {
  //   console.log(`cart_${data.unique_identifier}`);

  //   const loadCart = await getCart(`${data.unique_identifier}`);

  //   console.log("loadCart", loadCart);

  //   try {
  //     // check if currentCart is null only then set it to the loaded cart
  //     if (currentCart !== null) {
  //       console.log("current cart ", currentCart);
  //       toast.error("Please clear the current cart before reopening another one.");
  //     } else if (!loadCart) {
  //       const newCart = transformArrayToCart(data);
  //       console.log("newCart", newCart);
  //       useCartStore.setState({ currentCart: newCart });
  //       router.push("/");
  //     } else {
  //       useCartStore.setState({ currentCart: loadCart });
  //       router.push("/");
  //     }
  //   } catch (error) {
  //     console.error("Failed to load cart:", error);
  //     toast.error("Failed to load cart");
  //   }

  //   // redirect to POS
  // };

  const handleReOpen = async () => {
    console.log(`cart_${data.unique_identifier}`);

    // Retrieve shift data from localStorage
    const shiftData = JSON.parse(localStorage.getItem("start_shift") || "null");

    // Check if the shift is active based on the presence of a valid ID
    if (!shiftData?.user_id) { // Adjust condition if another field better indicates shift status
      toast.error("Please start a shift before reopening the cart!");
      return; // Stop further execution if shift is inactive
    }

    // Load the held cart from storage
    const loadCart = await getCart(`${data.unique_identifier}`);
    console.log("Loaded Held Cart:", loadCart);

    try {
      if (currentCart !== null) {
        console.log("Existing currentCart: ", currentCart);
        toast.error("Please clear the current cart before reopening another one!");
      } else if (!loadCart) {
        const newCart = transformArrayToCart(data);
        console.log("Transforming data into new cart:", newCart);

        // Set the new cart as currentCart and save it to localStorage
        useCartStore.setState({ currentCart: newCart });
        localStorage.setItem("currentCart", JSON.stringify(newCart));

        console.log("New Cart Set in currentCart:", useCartStore.getState().currentCart);
        toast.success("New Cart created and set.");
        router.push("/");
      } else {
        // Held cart is found, so set it as currentCart and save to localStorage.
        // Lines taken off the held cart since (on this till or another) stay off:
        // only the lines the server still has are reopened.
        const left = new Map<string, number>();
        for (const x of items) {
          const k = String(x.item_option_id).toUpperCase();
          left.set(k, (left.get(k) ?? 0) + 1);
        }
        if (isLatest && items.length > 0) loadCart.items = loadCart.items.filter((x) => {
          const k = String(x.item.stock_id).toUpperCase();
          const n = left.get(k) ?? 0;
          if (n < 1) return false;
          left.set(k, n - 1);
          return true;
        });
        await setCart(loadCart);
        useCartStore.setState({ currentCart: loadCart });
        localStorage.setItem("currentCart", JSON.stringify(loadCart));

        // Confirm the state update after a delay
        setTimeout(() => {
          console.log("Confirmed Cart in currentCart after setState:", useCartStore.getState().currentCart);
        }, 100);

        toast.success("Held Cart reopened and set.");
        router.push("/");
      }
    } catch (error) {
      console.error("Failed to load cart:", error);
      toast.error("Failed to load cart.");
    }
  };



  const handlePrint = async (data: TransactionReportItem) => {
    try {
      console.log("handlePrint", data);

      // Transform data to correct format
      const receiptData: SalesReceiptInformation = transformToReceiptFormat(data);

      const pdfBlob = await pdf(
        <EnhancedTransactionReceiptPDF
          data={receiptData}
          receipt_info={receipt_info!}
          account={account!}
          duplicate={false}
        />
      ).toBlob();

      const url = URL.createObjectURL(pdfBlob);

      // On mobile, iframes are blocked from calling print(). Open in a new
      // tab instead — the user can use the browser's native print/share menu.
      const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

      if (isMobile) {
        const newTab = window.open(url, "_blank");
        if (!newTab) {
          // Popup blocked — fall back to a temporary link download/open
          const a = document.createElement("a");
          a.href = url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        }
        // Revoke after a short delay to ensure the new tab has loaded
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return;
      }

      // Desktop: use iframe + print dialog
      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.top = "0";
      iframe.style.left = "0";
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      iframe.style.zIndex = "1000";
      iframe.src = url;
      document.body.appendChild(iframe);

      iframe.onload = () => {
        try {
          iframe.focus();
          iframe.contentWindow?.print();
          const cleanup = () => {
            if (document.body.contains(iframe)) {
              document.body.removeChild(iframe);
            }
            URL.revokeObjectURL(url);
          };
          if (iframe.contentWindow) {
            iframe.contentWindow.onafterprint = cleanup;
          }
          // Safety fallback — remove iframe after 60 s if onafterprint never fires
          setTimeout(cleanup, 60000);
        } catch (err) {
          console.error("Print dialog error:", err);
          if (document.body.contains(iframe)) document.body.removeChild(iframe);
          URL.revokeObjectURL(url);
        }
      };
    } catch (error) {
      console.error("Failed to print document:", error);
      toast.error("Failed to print document");
    }
  };

  const handleAuthorization = async () => {
    try {
      const auth = await submit_authorization_request(
        site_url!,
        site_company!.company_prefix,
        username,
        authPass,
        action,
      );
      if (auth) {
        setAuthorized(true);
        toast.success("Authorized");
      } else {
        setAuthorized(false);
        toast.error("Unauthorized to perform this action");
      }
    } catch (error) {
      toast.error("Authorization Failed: Something Went Wrong");
    } finally {
      setTimeout(() => {
        setAuthPass("");
        setAction("");
        setAuthorizationDialogOpen(false);
      }, 1500);
    }
  };

  const issueClearCart = async (id: string) => {
    console.log("issueClearCart");
    const response = await submit_clear_cart_request(
      site_url!,
      site_company!.company_prefix,
      id,
    );
    console.log("response", response);
    if (response?.message === "Success") {
      return true;
    } else {
      return false;
    }
  };

  const handleClearCart = async () => {
    if (authorized) {
      try {
        const result = await issueClearCart(data.unique_identifier);
        if (result) {
          toast.success("Transaction cleared successfully");
          onRefresh();
          router.refresh();
        } else {
          toast.error("Failed to clear transaction");
        }
      } catch (error) {
        console.log("error", error);
      } finally {
        onRefresh();
        router.replace("/transactions");
      }
    } else {
      setAction("edit_cart");
      setAuthorizationDialogOpen(true);
    }
  };

  const handleRemoveItem = async () => {
    if (!removeLine || removeBusy) return;
    if (!removeUser.trim() || !removePass) {
      toast.error("Enter the authoriser's user name and password");
      return;
    }
    setRemoveBusy(true);
    const result = await remove_held_cart_item(
      site_url!, site_company!.company_prefix, account?.id ?? "",
      data.unique_identifier, String(data.id), removeLine.index, removeLine.code, removeUser.trim(), removePass,
    );
    setRemoveBusy(false);
    setRemovePass("");
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    // this till's own copy of the cart loses the same line
    try {
      const local = await getCart(`${data.unique_identifier}`);
      if (local) {
        const same = (x?: DirectSales) =>
          !!x && String(x.item.stock_id).toUpperCase() === removeLine.code.toUpperCase();
        // the line that was clicked when the copy is in the same order, else the first with that code
        const at = same(local.items[removeLine.index])
          ? removeLine.index
          : local.items.findIndex((x) => same(x));
        if (at >= 0) {
          local.items.splice(at, 1);
          await setCart(local);
        }
      }
    } catch (error) {
      console.error("Could not update the local copy of the held cart", error);
    }
    toast.success(`${removeLine.name} removed from the held cart`);
    setRemoveLine(null);
    setRemoveUser("");
    onRefresh();
  };

  const roles = localStorage.getItem("roles");

  return (
    <Card key={data.unique_identifier}>
      <CardHeader>
        <CardTitle className="  flex-col space-y-2">
          <div className="flex items-center gap-4">
            {/* <Avatar className="hidden h-9 w-9 p-2 sm:flex">
              <User2Icon className="h-9 w-9 text-zinc-700" />
            </Avatar> */}
            <div className="grid w-full  gap-1">
              <div className="flex flex-row items-center justify-between gap-4">
                <p className="text-sm font-medium leading-none">
                  {data.customername}
                </p>
                <span
                  className={cn(
                    "flex flex-row items-center justify-evenly space-x-2 rounded-sm  p-1",
                    data.status === "1" && status === "Completed"
                      ? "bg-green-200"
                      : data.status === "1" && status !== "Completed"
                        ? "bg-lime-300"
                        : data.status === "0"
                          ? "bg-orange-200"
                          : "bg-red-200",
                  )}
                >
                  {(data.status === "1" || status === "Completed") && (
                    <CheckCheckIcon className="h-3 w-3 text-emerald-950" />
                  )}
                  {data.status === "0" && (
                    <Timer className="h-3 w-3 text-orange-950" />
                  )}
                  {data.status === "2" && (
                    <XIcon className="h-3 w-3 text-red-950" />
                  )}
                  {data.status === "2" && (
                    <p className="text-xs text-red-950">Cleared</p>
                  )}
                  {status === "Completed" && (
                    <p className="text-xs text-emerald-950">Completed</p>
                  )}
                  {data.status === "1" && status !== "Completed" && (
                    <p className="text-xs text-emerald-950">Processed</p>
                  )}
                  {data.status === "0" && (
                    <p className="text-xs text-orange-950">On Hold</p>
                  )}
                  {data.status === "3" && status === "Held" && (
                    <p className="text-xs text-red-950">Cancelled</p>
                  )}
                </span>
              </div>
              <div className="flex flex-row items-center justify-between gap-4">
                <p className="text-sm text-muted-foreground">POS {data.id}</p>
              </div>
            </div>
          </div>
        </CardTitle>
        <CardDescription>
          <div className="flex flex-row items-center justify-between gap-4">
            <p>{new Date(data.pdate).toLocaleDateString()}</p>
            <p>{new Date(data.pdate).toLocaleTimeString()}</p>
          </div>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-56">
          <Table className="h-full">
            <TableHeader>
              <TableRow>
                {/* {data.status === "0" && <TableHead></TableHead>} */}
                <TableHead>Item</TableHead>
                <TableHead>Qty</TableHead>
                <TableHead>Price</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length > 0 &&
                items.map((x, index) => (
                  <TableRow key={`${x.item_option_id}-${index}`}>
                    {/* {data.status === "0" && (
                      <TableCell className="w-[20px] text-xs">
                        <Checkbox
                          checked={selectedItems.includes(x.item_option_id)}
                          onCheckedChange={() =>
                            toggleItemSelection(x.item_option_id)
                          }
                        />
                      </TableCell>
                    )} */}
                    <TableCell
                      className={cn(
                        selectedItems.includes(x.item_option_id)
                          ? "line-through"
                          : "",
                        "w-[200px] text-xs",
                      )}
                    >
                      {x.item_option}
                    </TableCell>
                    <TableCell
                      className={cn(
                        selectedItems.includes(x.item_option_id)
                          ? "line-through"
                          : "",
                        "w-[60px] text-xs",
                      )}
                    >
                      {x.quantity}
                    </TableCell>
                    <TableCell
                      className={cn(
                        selectedItems.includes(x.item_option_id)
                          ? "line-through"
                          : "",
                        "text-xs",
                      )}
                    >
                      KES {x.price}
                    </TableCell>
                    {data.status === "0" && isLatest && items.length > 1 && (
                      <TableCell className="w-[28px] p-0 text-right">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-6 w-6 text-red-600"
                          title="Remove this item from the held cart"
                          onClick={() => setRemoveLine({ index, code: x.item_option_id, name: x.item_option })}
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </ScrollArea>
        <div className="mt-4 flex flex-row items-center justify-between gap-4">
          <p className="text-md font-semibold text-zinc-900">Total</p>
          <p className="text-md font-semibold   text-zinc-900">
            KES {data.ptotal}
          </p>
        </div>
        <Dialog
          open={removeLine !== null}
          onOpenChange={(open) => { if (!open && !removeBusy) { setRemoveLine(null); setRemovePass(""); } }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Remove item from held cart</DialogTitle>
              <DialogDescription>
                {removeLine?.name} ({removeLine?.code}) will be taken off this held cart. A user with the
                hold cart right must sign in to approve it.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div className="grid w-full max-w-sm items-center gap-1.5">
                <Label htmlFor="remove-item-username">Username</Label>
                <Input
                  type="text"
                  id="remove-item-username"
                  placeholder={"Authorization Username"}
                  value={removeUser}
                  onChange={(e) => setRemoveUser(e.target.value)}
                />
              </div>
              <div className="grid w-full max-w-sm items-center gap-1.5">
                <Label htmlFor="remove-item-pass">Password</Label>
                <Input
                  type="password"
                  id="remove-item-pass"
                  placeholder={"Authorization Password"}
                  value={removePass}
                  onChange={(e) => setRemovePass(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void handleRemoveItem(); } }}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="destructive" disabled={removeBusy} onClick={() => void handleRemoveItem()}>
                {removeBusy ? "Removing..." : "Remove item"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog
          open={authorizationDialogOpen}
          onOpenChange={setAuthorizationDialogOpen}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Authorize</DialogTitle>
              <DialogDescription>Authorize cart actions</DialogDescription>
            </DialogHeader>
            <div className="flex items-center space-x-2">
              <div className="grid flex-1 gap-2">
                <div className="grid gap-3">
                  <div className="grid w-full max-w-sm items-center gap-1.5">
                    <Label htmlFor="auth-cart-pass">Username</Label>
                    <Input
                      type="text"
                      id="auth-cart-username"
                      placeholder={"Authorization Username"}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                  </div>
                  <div className="grid w-full max-w-sm items-center gap-1.5">
                    <Label htmlFor="auth-cart-pass">Password</Label>
                    <Input
                      type="password"
                      id="auth-cart-pass"
                      placeholder={"Authorization Password"}
                      value={authPass}
                      onChange={(e) => setAuthPass(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => handleAuthorization()}>Authorize</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
      {(data.status === "1" || status === "Completed") && (
        <CardFooter className="flex flex-row justify-between space-x-3 border-t p-4">
          <Dialog>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline" className="flex-grow gap-2">
                <InfoIcon className="h-3.5 w-3.5" />
                Info
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[425px]">
              <Card>
                <CardHeader>
                  <CardTitle>Invoice Payments</CardTitle>
                  <CardDescription>
                    <div className="flex flex-row items-center justify-between gap-4">
                      <p>
                        The following are the corresponding payments made for
                        the invoice.
                      </p>
                    </div>
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-56">
                    <Table className="h-full">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Name</TableHead>
                          <TableHead>Amount</TableHead>
                          <TableHead>Type</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {payments &&
                          payments.length > 0 &&
                          payments.map((x) => (
                            <TableRow key={x.name}>
                              <TableCell className="w-[200px] text-xs">
                                {x.name}
                              </TableCell>
                              <TableCell className="w-[70px] text-xs">
                                {x.TransAmount}
                              </TableCell>
                              <TableCell className="text-xs">
                                {x.Transtype}
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>
            </DialogContent>
          </Dialog>
          <Button
            size="sm"
            variant="default"
            className="flex-grow gap-2"
            onClick={() => handlePrint(data)}
          >
            <PrinterIcon className="h-3.5 w-3.5" />
            Re-Print
          </Button>
        </CardFooter>
      )}
      {data.status === "0" && (
        <CardFooter className="flex flex-row justify-between space-x-3 border-t p-4">
          <Button
            size="sm"
            variant="destructive"
            onClick={handleClearCart}
            className="flex-grow gap-2"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            Clear
          </Button>
          {!roles?.includes("mBranchManager") && (
            <Button
              onClick={handleReOpen}
              size="sm"
              variant="default"
              className="flex-grow gap-2"
            >
              <CopyIcon className="h-3.5 w-3.5" />
              Open
            </Button>
          )}

        </CardFooter>
      )}
    </Card>
  );
};

export default TransactionCard;
