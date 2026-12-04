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
  submit_authorization_request,
  submit_clear_cart_request,
  submit_delete_held_cart_item_request,
} from "~/lib/actions/user.actions";
import { Textarea } from "../ui/textarea";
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
  // onPrint: (data: TransactionReportItem) => void;
}
const TransactionCard = ({ data, status, onRefresh }: TransactionCardProps) => {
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

  // Per-line delete on a held cart: reason + approver with the edit_cart right
  const [lineToDelete, setLineToDelete] = useState<{
    index: number;
    item: TransactionInvItem;
  } | null>(null);
  const [deleteReason, setDeleteReason] = useState<string>("");
  const [deleteUsername, setDeleteUsername] = useState<string>("");
  const [deletePass, setDeletePass] = useState<string>("");
  const [deleting, setDeleting] = useState<boolean>(false);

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
        // Held cart is found, so set it as currentCart and save to localStorage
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

  const openDeleteLine = (index: number, item: TransactionInvItem) => {
    if (items.length <= 1) {
      toast.error("This is the only item in the cart. Use Clear instead.");
      return;
    }
    setDeleteReason("");
    setDeletePass("");
    setLineToDelete({ index, item });
  };

  const closeDeleteLine = () => {
    if (deleting) return;
    setLineToDelete(null);
    setDeleteReason("");
    setDeletePass("");
  };

  // Keep the copy of the held cart on this device in step, so Open does not
  // bring the deleted line back.
  const removeLineFromLocalCart = async (item: TransactionInvItem) => {
    try {
      const localCart = await getCart(`${data.unique_identifier}`);
      if (!localCart) return;
      const qty = parseFloat(item.quantity);
      let idx = localCart.items.findIndex(
        (x) => x.item.stock_id === item.item_option_id && x.quantity === qty,
      );
      if (idx === -1) {
        idx = localCart.items.findIndex(
          (x) => x.item.stock_id === item.item_option_id,
        );
      }
      if (idx === -1) return;
      await setCart({
        ...localCart,
        items: localCart.items.filter((_, i) => i !== idx),
      });
    } catch (error) {
      console.error("Failed to update local held cart", error);
    }
  };

  const handleDeleteLine = async () => {
    if (!lineToDelete) return;
    const reason = deleteReason.trim();
    if (reason.length < 3) {
      toast.error("Enter the reason for deleting this item");
      return;
    }
    if (!deleteUsername.trim() || !deletePass) {
      toast.error("Enter the authorizing username and password");
      return;
    }
    setDeleting(true);
    try {
      const response = await submit_delete_held_cart_item_request(
        site_url!,
        site_company!.company_prefix,
        {
          posid: data.unique_identifier,
          line_no: lineToDelete.index,
          item_option_id: lineToDelete.item.item_option_id,
          quantity: lineToDelete.item.quantity,
          reason,
          username: deleteUsername.trim(),
          password: deletePass,
          user_id: account?.id ?? "",
        },
      );
      if (response.status === "Success") {
        await removeLineFromLocalCart(lineToDelete.item);
        toast.success(`${lineToDelete.item.item_option} removed from held cart`);
        setLineToDelete(null);
        setDeleteReason("");
        setDeletePass("");
        onRefresh();
      } else {
        toast.error(response.message || "Failed to delete item");
      }
    } finally {
      setDeleting(false);
    }
  };

  const isHeld = data.status === "0";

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
                {isHeld && <TableHead className="w-[36px]" />}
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
                    {isHeld && (
                      <TableCell className="w-[36px] p-1 text-right">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-red-600 hover:bg-red-100 hover:text-red-700"
                          title="Delete this item"
                          aria-label={`Delete ${x.item_option}`}
                          onClick={() => openDeleteLine(index, x)}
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
        <Dialog
          open={lineToDelete !== null}
          onOpenChange={(open) => !open && closeDeleteLine()}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Delete item from held cart</DialogTitle>
              <DialogDescription>
                POS {data.id}. Only this line is removed; the rest of the cart
                stays on hold.
              </DialogDescription>
            </DialogHeader>
            {lineToDelete && (
              <div className="grid gap-4">
                <div className="flex items-center justify-between rounded-md border p-3 text-sm">
                  <span className="font-medium">
                    {lineToDelete.item.item_option}
                  </span>
                  <span className="text-muted-foreground">
                    {lineToDelete.item.quantity} x KES {lineToDelete.item.price}
                  </span>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`del-reason-${data.id}`}>
                    Reason <span className="text-red-600">*</span>
                  </Label>
                  <Textarea
                    id={`del-reason-${data.id}`}
                    placeholder="Why is this item being removed?"
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    maxLength={255}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`del-user-${data.id}`}>
                    Authorization username
                  </Label>
                  <Input
                    id={`del-user-${data.id}`}
                    type="text"
                    autoComplete="off"
                    value={deleteUsername}
                    onChange={(e) => setDeleteUsername(e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`del-pass-${data.id}`}>
                    Authorization password
                  </Label>
                  <Input
                    id={`del-pass-${data.id}`}
                    type="password"
                    autoComplete="new-password"
                    value={deletePass}
                    onChange={(e) => setDeletePass(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleDeleteLine()}
                  />
                </div>
              </div>
            )}
            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                onClick={closeDeleteLine}
                disabled={deleting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteLine}
                disabled={deleting || deleteReason.trim().length < 3}
              >
                {deleting ? "Deleting..." : "Delete item"}
              </Button>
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
