"use client";
import React, { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "~/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  fetch_site_info,
  password_rule_problems,
  request_reset_code,
  reset_password_with_code,
} from "~/lib/actions/user.actions";

/*
 * Forgot password: the ERP texts and emails a 6-digit code, the user types it here with a
 * new password. Opened from the sign-in page with ?site=<site name>&cp=<company prefix>
 * (&company=<name>&un=<username>), the company picked there.
 */

type Step = "request" | "reset";

const ForgotPassword = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const site = searchParams.get("site") ?? "";
  const company_prefix = searchParams.get("cp") ?? "";
  const company_name = searchParams.get("company") ?? "";

  const [siteUrl, setSiteUrl] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("request");
  const [identifier, setIdentifier] = useState(searchParams.get("un") ?? "");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // Seconds until "Send a new code" opens again (the server allows one a minute).
  const [resendIn, setResendIn] = useState(0);

  const missingCompany = site === "" || company_prefix === "";

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  // The company's ERP address, as the sign-in page finds it.
  const companyUrl = async (): Promise<string | null> => {
    if (siteUrl) return siteUrl;
    const info = await fetch_site_info(site);
    const url = info?.[0]?.company_url ?? null;
    setSiteUrl(url);
    return url;
  };

  const sendCode = async () => {
    if (identifier.trim() === "") {
      setError("Enter your username, email or phone number.");
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const url = await companyUrl();
      if (!url) {
        setError("Company information not found. Go back and check the site name.");
        return;
      }
      const result = await request_reset_code(url, company_prefix, identifier);
      if (!result.success) {
        setError(result.message);
        if (result.retry_after_seconds) setResendIn(result.retry_after_seconds);
        return;
      }
      setCode("");
      setStep("reset");
      setResendIn(result.resend_after_seconds ?? 60);
      const minutes = Math.round((result.expires_in_seconds ?? 600) / 60);
      setInfo(
        `If an account matches, a 6-digit code has been sent by SMS and email to the phone and email on it. It works for ${minutes} minutes.`,
      );
    } finally {
      setIsLoading(false);
    }
  };

  const reset = async () => {
    const typed = code.replace(/\D/g, "");
    if (typed.length !== 6) {
      setError("Enter the 6-digit code from the SMS or email.");
      return;
    }
    const problems = password_rule_problems(newPassword, identifier);
    if (problems.length) {
      setError("The password needs " + problems.join(", ") + ".");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The two passwords do not match.");
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const url = await companyUrl();
      if (!url) {
        setError("Company information not found. Go back and check the site name.");
        return;
      }
      const result = await reset_password_with_code(url, company_prefix, identifier, typed, newPassword);
      if (!result.success) {
        setError(result.message);
        // A dead code can't be retried: back to asking for a new one.
        if (result.code === "CODE_EXPIRED" || result.code === "TOO_MANY_ATTEMPTS") {
          setCode("");
          setInfo(null);
          setStep("request");
        }
        return;
      }
      toast.success("Password reset. Sign in with your new password.");
      router.replace("/sign-in");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center py-2">
      <Card className="mx-auto w-full max-w-md">
        <CardHeader>
          <div className="flex flex-row items-center justify-center">
            <Image src={"/images/image-192.png"} alt="Digisales Logo" width={80} height={80} priority />
          </div>
          <CardTitle className="text-2xl">Forgot password</CardTitle>
          <CardDescription>
            {company_name || company_prefix ? `${company_name || company_prefix}. ` : ""}
            {step === "request"
              ? "Enter your username, email or phone number. We will send a 6-digit code to the phone and email on your account."
              : info}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {missingCompany ? (
            <div className="space-y-4">
              <p className="text-sm text-destructive">
                Enter the site name and pick your company on the sign-in page first, then click Forgot password.
              </p>
              <Button asChild className="w-full">
                <Link href="/sign-in">Back to sign in</Link>
              </Button>
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void (step === "request" ? sendCode() : reset());
              }}
            >
              {step === "request" ? (
                <div className="space-y-2">
                  <Label htmlFor="identifier">Username, email or phone</Label>
                  <Input
                    id="identifier"
                    autoComplete="username"
                    autoCapitalize="none"
                    value={identifier}
                    onChange={(e) => {
                      setIdentifier(e.target.value);
                      setError(null);
                    }}
                    disabled={isLoading}
                  />
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="code">6-digit code</Label>
                    <Input
                      id="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      className="text-center text-xl tracking-[0.5em]"
                      value={code}
                      onChange={(e) => {
                        setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                        setError(null);
                      }}
                      disabled={isLoading}
                      autoFocus
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="new_password">New password</Label>
                    <div className="relative">
                      <Input
                        id="new_password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          setError(null);
                        }}
                        disabled={isLoading}
                        className="pr-10"
                      />
                      <button
                        type="button"
                        className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="confirm_password">Confirm new password</Label>
                    <Input
                      id="confirm_password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        setError(null);
                      }}
                      disabled={isLoading}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    At least 8 characters, with a letter and a digit, not your username.
                  </p>
                </>
              )}

              {error ? <p className="text-sm text-destructive">{error}</p> : null}

              <Button
                type="submit"
                className="w-full"
                disabled={isLoading || (step === "request" && resendIn > 0)}
              >
                {isLoading ? (
                  <Loader2 size={20} className="animate-spin" />
                ) : step === "request" ? (
                  resendIn > 0 ? `Send code (${resendIn}s)` : "Send code"
                ) : (
                  "Reset password"
                )}
              </Button>

              {step === "reset" ? (
                <div className="flex flex-col items-center gap-2 text-sm">
                  <button
                    type="button"
                    className="font-semibold text-primary disabled:text-muted-foreground"
                    disabled={isLoading || resendIn > 0}
                    onClick={() => void sendCode()}
                  >
                    {resendIn > 0 ? `Send a new code in ${resendIn}s` : "Send a new code"}
                  </button>
                  <button
                    type="button"
                    className="font-semibold text-primary"
                    disabled={isLoading}
                    onClick={() => {
                      setStep("request");
                      setError(null);
                      setInfo(null);
                    }}
                  >
                    Use a different username
                  </button>
                </div>
              ) : null}

              <div className="text-center text-sm">
                <Link href="/sign-in" className="text-muted-foreground hover:underline">
                  Back to sign in
                </Link>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default ForgotPassword;
