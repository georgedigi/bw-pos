"use client";
import dynamic from "next/dynamic";
import React, { useEffect, useState } from "react";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "~/components/ui/resizable";

import PaymentOptions from "~/components/common/payment-options";
import { useAuthStore } from "~/store/auth-store";
import { Button } from "~/components/ui/button";
import { usePayStore } from "~/store/pay-store";
import { tallyTotalAmountPaid } from "~/lib/utils";
import { useRouter } from "next/navigation";
import { Dialog, DialogTrigger } from "@radix-ui/react-dialog";
import { Card, CardHeader } from "~/components/ui/card";
import {
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Separator } from "~/components/ui/separator";
import { Label } from "~/components/ui/label";
import { CustomerComboBox } from "~/components/common/customercombo";
import { useCustomers } from "~/hooks/use-customer-payments";
import { Users2 } from "lucide-react";
import { DashboardLayout } from "~/components/common/dashboard-layout";
import Image from "next/image";
import { Input } from "~/components/ui/input";
import { useMediaQuery } from "~/hooks/use-media-query";
import { useCardStore } from "~/store/card-store";
import { toast } from "sonner";
const AmountInput = dynamic(() => import("~/components/amount-input-box"), {
  ssr: false,
});

const Payment = () => {
  const { site_company } = useAuthStore();

  const [amount, setAmount] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>({
    branch_code: "8",
    br_name: "CASH SALE-POS",
    branch_ref: "CASH",
    debtor_no: "8",
    lat: "",
    lon: "",
    is_farmer: "0",
    sales_type: "1",
    pin: "",
  });
  const [pin, setPin] = useState<string>(selectedCustomer?.pin ?? "");
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [pinDialogOpen, setPinDialogOpen] = useState<boolean>(false);
  const { paymentCarts, clearPaymentCarts } = usePayStore();
  const totalPaid = tallyTotalAmountPaid(paymentCarts);
  const router = useRouter();
  const { customer } = useCustomers();

  // Leaving drops the payments added so far. A card payment in progress must
  // finish or be cancelled first; an approved one is offered again under Card.
  const cancelPayment = () => {
    if (useCardStore.getState().waiting) {
      toast.error("A card payment is in progress. Wait for it or cancel it in Card first.");
      return;
    }
    const hasCard = paymentCarts.some((c) => c.paymentType === "CARD" && c.payments.length > 0);
    if (
      hasCard &&
      !window.confirm(
        "This sale has an approved card payment. The customer was charged. Leave anyway? It will be offered again under Card until a sale uses it or it is refunded in the ERP.",
      )
    )
      return;
    clearPaymentCarts();
    router.back();
  };

  // Render only one layout. Hiding the other with CSS still mounts it, so every
  // query and effect inside AmountInput/PaymentOptions ran twice per visit.
  // `layoutReady` holds rendering until the media query has resolved on the
  // client, otherwise desktop tills would mount the mobile layout first.
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [layoutReady, setLayoutReady] = useState(false);
  useEffect(() => setLayoutReady(true), []);

  // Shared customer + PIN selectors used in both layouts
  const CustomerSelector = (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogTrigger asChild>
        <Card className="cursor-pointer py-2 hover:bg-accent focus:bg-accent">
          <CardHeader className="flex-col items-center justify-center p-2">
            <Users2 className="h-10 w-10 font-light" />
            <h4 className="text-center text-sm font-normal">
              {selectedCustomer ? selectedCustomer.br_name : "Select Customer"}
            </h4>
          </CardHeader>
        </Card>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Select Customer</DialogTitle>
        </DialogHeader>
        <div className="flex items-center space-x-2">
          <div className="grid flex-1 gap-2">
            <ul className="grid gap-3">
              <Separator className="my-2" />
              <Label>Select Customer</Label>
              <CustomerComboBox
                type="Customer"
                data={customer}
                setSelected={setSelectedCustomer}
              />
            </ul>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => setDialogOpen(false)}>Submit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  const PinSelector = (
    <Dialog open={pinDialogOpen} onOpenChange={setPinDialogOpen}>
      <DialogTrigger asChild>
        <Card className="cursor-pointer py-2 hover:bg-accent focus:bg-accent">
          <CardHeader className="flex-col items-center justify-center px-3 py-2">
            <Image
              src={"/images/kra-logo.png"}
              width={50}
              height={50}
              alt="kra-logo"
            />
            <h4 className="text-center text-sm font-normal">
              {pin.length >= 10 ? pin : "Customer Pin"}
            </h4>
          </CardHeader>
        </Card>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Customer KRA Pin</DialogTitle>
        </DialogHeader>
        <div className="flex items-center space-x-2">
          <div className="grid flex-1 gap-2">
            <ul className="grid gap-3">
              <Separator className="my-2" />
              <Input
                type="text"
                className="h-14 border-gray-700 bg-transparent px-1 text-right shadow-none"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Customer Pin"
              />
            </ul>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => setPinDialogOpen(false)}>Submit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return (
    <DashboardLayout title={site_company?.branch ?? ""}>
      {/* ── Mobile layout (< md) ── */}
      {layoutReady && !isDesktop && (
      <div className="flex flex-col gap-4 p-4 pb-24">
        <Button
          onClick={cancelPayment}
          variant="destructive"
          className="w-full"
        >
          X Cancel
        </Button>

        {/* Payment method tiles */}
        <div className="rounded-lg border p-4">
          <p className="mb-2 text-sm font-semibold text-muted-foreground">
            Select Payment Method
          </p>
          <PaymentOptions amount={amount} setAmount={setAmount} />
        </div>

        {/* Customer + PIN */}
        <div className="flex flex-row gap-3">
          {CustomerSelector}
          {PinSelector}
        </div>

        {/* Amount input / submit */}
        <div className="rounded-lg border p-4">
          <AmountInput
            value={amount}
            onChange={setAmount}
            paid={totalPaid}
            selectedCustomer={selectedCustomer}
            pin={pin}
            setPin={setPin}
          />
        </div>
      </div>
      )}

      {/* ── Desktop layout (≥ md) ── */}
      {layoutReady && isDesktop && (
      <div>
        <ResizablePanelGroup
          direction="horizontal"
          className="min-h-[100vh] max-w-[100vw] rounded-lg border"
        >
          <ResizablePanel defaultSize={25}>
            <div className="flex h-full flex-col items-start justify-start space-y-4 p-6">
              <Button
                onClick={cancelPayment}
                variant="destructive"
                className="w-full"
              >
                X Cancel
              </Button>
              <PaymentOptions amount={amount} setAmount={setAmount} />
            </div>
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel
            defaultSize={75}
            className="flex h-full flex-col justify-between py-2"
          >
            <div className="flex flex-row space-x-4 px-6">
              {CustomerSelector}
              {PinSelector}
            </div>
            <div className="h-full flex-col items-start justify-between p-6">
              <AmountInput
                value={amount}
                onChange={setAmount}
                paid={totalPaid}
                selectedCustomer={selectedCustomer}
                pin={pin}
                setPin={setPin}
              />
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      )}
    </DashboardLayout>
  );
};

export default Payment;
