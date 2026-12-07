"use client";

import React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useCardCtx } from "~/hooks/use-card-ctx";
import { useCardStore } from "~/store/card-store";
import { CardError, type CardTill, default_counter_name, register_till, till_status, unlink_phone } from "~/lib/card-terminal";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export function CardTerminalSettings() {
  const ctx = useCardCtx();
  const tillName = useCardStore((s) => s.till_name);
  const setTillName = useCardStore((s) => s.set_till_name);
  const waiting = useCardStore((s) => s.waiting);
  const [name, setName] = React.useState(tillName || default_counter_name(ctx));
  const [till, setTill] = React.useState<CardTill | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [unlinking, setUnlinking] = React.useState<string | null>(null);
  const busy = waiting || loading || saving || unlinking !== null;

  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const result = await till_status(ctx);
      setTill(result);
      setTillName(result.till_name);
      setError(null);
    } catch (e) {
      if (e instanceof CardError && e.code === "NOT_REGISTERED") {
        setTill(null);
        setError(null);
      } else setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [ctx, setTillName]);

  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const save = async () => {
    if (busy) return;
    if (!name.trim()) return setError("Give this counter a name, e.g. Counter 1.");
    setSaving(true);
    try {
      const result = await register_till(ctx, name.trim());
      setTill(result);
      setTillName(result.till_name);
      setName(result.till_name);
      setError(null);
      toast.success("Card counter saved");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const unlink = async (deviceId: string, phoneName: string) => {
    if (busy || !window.confirm(`Stop ${phoneName} taking card payments for this counter?`)) return;
    setUnlinking(deviceId);
    try {
      setTill(await unlink_phone(ctx, deviceId));
      setError(null);
      toast.success(`${phoneName} unlinked`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUnlinking(null);
    }
  };

  return (
    <Card id="card-payments" className="scroll-mt-6">
      <CardHeader>
        <CardTitle>Card payments</CardTitle>
        <CardDescription>Name this counter and manage its linked card phones. The card account is configured in the ERP.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="card-counter-name">Counter name</Label>
          {till && <p className="text-sm text-muted-foreground">Registered as {till.till_name}</p>}
          <div className="flex flex-wrap gap-2">
            <Input id="card-counter-name" className="min-w-0 flex-1" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Counter 1" />
            <Button disabled={busy} onClick={() => void save()}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {till ? "Save name" : "Set up counter"}
            </Button>
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Linked card phones</h3>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void refresh()}>
              <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">To link a phone, sign into the same company in the card app, open Card Terminal and select this counter.</p>
          {!till?.phones.length && <p className="text-sm">{loading ? "Checking linked phones…" : "No card phones linked."}</p>}
          {till?.phones.map((phone) => (
            <div key={phone.phone_device_id} className="flex items-center gap-3 rounded-lg border p-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="break-words font-medium">{phone.phone_name}{phone.user_name ? ` · ${phone.user_name}` : ""}</p>
                <p className="text-muted-foreground">{phone.online ? "Ready" : phone.last_seen_at ? `Last seen ${new Date(phone.last_seen_at).toLocaleString()}` : "Offline"}</p>
              </div>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void unlink(phone.phone_device_id, phone.phone_name)}>
                {unlinking === phone.phone_device_id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Unlink
              </Button>
            </div>
          ))}
        </div>
        {waiting && <p className="text-sm text-muted-foreground">Wait for the current card payment to finish before changing settings.</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </CardContent>
    </Card>
  );
}
