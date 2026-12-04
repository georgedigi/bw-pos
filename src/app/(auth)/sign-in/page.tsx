"use client";
import React, { useState, useEffect } from "react";

import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import Image from "next/image";
import CustomInput from "~/components/common/custom-input";
import { authFormSchema } from "~/lib/utils";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Form } from "~/components/ui/form";
import { ComboBoxResponsive } from "~/components/common/combobox";
import {
  fetch_site_info,
  fetch_company_details,
  fetch_sites,
  signIn,
  fetch_user_roles,
  type ActiveSession,
} from "~/lib/actions/user.actions";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuthStore } from "~/store/auth-store"; // Adjust the path as needed
const SignIn = () => {

  interface IpResponse {
    ip: string; 
  }

  interface IpapiResponse {
    ip: string;
    city?: string;
    country?: string;
  }

  const router = useRouter();
  const searchParams = useSearchParams();
  const [siteInfo, setSiteInfo] = useState<SiteCompany[] | null>(null);
  const [selectedCompany, setSelectedCompany] = useState<SiteCompany | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(false);
  // Sign-in refused at the limit: the sessions holding the slot, and why.
  const [limitRefusal, setLimitRefusal] = useState<{ message: string; sessions: ActiveSession[] } | null>(null);

  const [userIp, setUserIp] = useState<string | null>(null);

  const { account, site_url, site_company, site_info } = useAuthStore();

  const update_site_info = useAuthStore((state) => state.set_site_info);
  const set_site_url = useAuthStore((state) => state.set_site_url);
  const set_receipt_info = useAuthStore((state) => state.set_receipt_info);
  const update_company_site = useAuthStore((state) => state.set_site_company);
  const update_account = useAuthStore((state) => state.set_account_info);

  const formSchema = authFormSchema();
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      site_name: "",
      username: "",
      password: "",
    },
  });

  const fetchUserIp = async () => {
    try {
      const response = await fetch('https://ipapi.co/json/');
      const data = await response.json() as IpapiResponse;
  
      if (typeof data.ip === 'string') {
        setUserIp(data.ip);
        console.log('User IP:', data.ip);
      } else {
        throw new Error('Invalid IP format from ipapi.co');
      }
    } catch (error) {
      console.error('Failed to fetch IP address', error);
  
      try {
        const fallbackResponse = await fetch('https://api.ipify.org?format=json', {
          headers: {
            'Accept': 'application/json',
          },
          next: {
            revalidate: 3600, // Cache for 1 hour
          },
        });
        const fallbackData: IpResponse = await fallbackResponse.json();
  
        if (typeof fallbackData.ip === 'string') {
          setUserIp(fallbackData.ip);
          console.log('User IP (fallback):', fallbackData.ip);
        } else {
          throw new Error('Invalid IP format from ipify');
        }
      } catch (fallbackError) {
        console.error('Fallback IP fetch failed', fallbackError);
        setUserIp(null);
      }
    }
  };
  

  useEffect(() => {
    void fetchUserIp();
  }, []);

  const handleEnterSite = async () => {
    console.log("Getting Site Info", form.getValues().site_name);

    try {
      setIsLoading(true);
      const response = await fetch_sites(form.getValues().site_name);

      if (response == null) {
        toast.error("Something Went Wrong");
      } else {
        setSiteInfo(response);
      }
    } catch (error: any) {
      console.log(error.message);
    } finally {
      setIsLoading(false);
    }
  };



  const onSubmit = async (data: z.infer<typeof formSchema>, replace_session_id?: string) => {
    setIsLoading(true);
    setLimitRefusal(null);
    try {
      const company_information: SiteInfo[] | null = await fetch_site_info(
        data.site_name ?? ""
      );

      if (!company_information || company_information.length === 0) {
        toast.error("Company information not found. Please check site name.");
        return;
      }

      console.log("Attempting login with:", {
        company_url: company_information[0]!.company_url,
        username: data.username,
        selected_company: selectedCompany?.company_prefix
      });

      const login_result = await signIn({
        company_url: company_information[0]!.company_url,
        username: data.username,
        password: data.password,
        selected_company: selectedCompany?.company_prefix ?? "",
        ip: userIp || "",
        replace_session_id,
      });

      console.log("Login result:", login_result);

      if (!login_result.success) {
        // The server's own words: wrong password names the company, too many
        // attempts / deactivated / sign-in limit each say so.
        toast.error(login_result.message);
        if (login_result.reason === "SESSION_LIMIT_REACHED") {
          setLimitRefusal({ message: login_result.message, sessions: login_result.active_sessions ?? [] });
        }
        return;
      }

      // At this point TypeScript knows login_result.data is UserAccountInfo
      try {
        console.log("Fetching receipt info...");
        const receipt_info = await fetch_company_details(
          company_information[0]!.company_url,
          selectedCompany!.company_prefix
        );

        if (!receipt_info) {
          toast.error("Failed to load company details");
          return;
        }

        console.log("Fetching user roles...");
        const roles = await fetch_user_roles(
          company_information[0]!.company_url,
          selectedCompany!.company_prefix,
          login_result.data.role_id,
          login_result.data.id
        );

        if (!roles) {
          toast.error("Failed to load user roles");
          return;
        }

        // Store roles in localStorage
        localStorage.setItem("roles", JSON.stringify(roles));

        // Update all required information
        update_account(login_result.data);
        update_site_info(company_information[0]!);
        set_receipt_info(receipt_info);
        set_site_url(company_information[0]!.company_url);
        update_company_site(selectedCompany!);

        // Show success message
        toast.success("Login successful!");

        // Navigate to appropriate page
        handle_page_to_navigate_to();

      } catch (innerError) {
        console.error("Post-login setup error:", innerError);
        toast.error("Failed to complete login setup");
      }

    } catch (error) {
      console.error("Login error:", error);
      if (error instanceof Error) {
        toast.error(`Login failed: ${error.message}`);
      } else {
        toast.error("An unexpected error occurred");
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Page Actions
  const handle_page_to_navigate_to = () => {
    const query_search_params = new URLSearchParams(searchParams);
    const page_flag = query_search_params.get("page_flag");

    console.log("PAGE FLAG", page_flag);

    if (page_flag === "manual-milk-collection") {
      // navigate("/manual-milk-collection");
    }

    router.replace("/dashboard");
  };

  useEffect(() => {
    if (account) {
      handle_page_to_navigate_to();
    }
  }, [account]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center py-2">
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <div className="flex flex-row items-center justify-center">
            <Image
              src={"/images/image-192.png"}
              alt="Digisales Logo"
              width={80}
              height={80}
              priority
            />
          </div>

          <CardTitle className="text-2xl">Digisales</CardTitle>
          <CardDescription>
            Please enter your details to get started
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4">
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit((d) => onSubmit(d))}
                className="space-y-4"
              >
                <CustomInput
                  control={form.control}
                  label="Site Name"
                  name="site_name"
                  placeholder="Site Name"
                  type="text"
                  on_blur={() => void handleEnterSite()}
                />
                <CustomInput
                  control={form.control}
                  label="Username"
                  name="username"
                  placeholder="Enter Username"
                  type="text"
                />
                <CustomInput
                  control={form.control}
                  name="password"
                  label="Password"
                  placeholder="Enter Password"
                  type="password"
                />
                <ComboBoxResponsive
                  type={"Company Name"}
                  data={siteInfo}
                  setSelected={setSelectedCompany}
                />

                {limitRefusal ? (
                  <div className="rounded-md border border-destructive p-3 text-sm">
                    <p className="mb-2 font-medium text-destructive">{limitRefusal.message}</p>
                    {limitRefusal.sessions.map((s) => (
                      <div key={s.session_id} className="flex items-center justify-between gap-2 py-1">
                        <span>
                          {s.device_name || s.browser || s.platform || "Unknown device"} (
                          {s.channel === "erp" ? "ERP" : "app"}
                          {s.user_name ? `, ${s.user_name}` : ""})
                        </span>
                        {s.can_end ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isLoading}
                            onClick={() => void onSubmit(form.getValues(), s.session_id)}
                          >
                            Sign out there, sign in here
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="text-right text-sm">
                  <button
                    type="button"
                    className="font-semibold text-primary hover:underline"
                    onClick={() => {
                      const site = form.getValues().site_name.trim();
                      if (site === "" || !selectedCompany) {
                        toast.error("Enter the site name and pick your company first.");
                        return;
                      }
                      const q = new URLSearchParams({
                        site,
                        cp: selectedCompany.company_prefix,
                        company: selectedCompany.branch,
                        un: form.getValues().username,
                      });
                      router.push(`/forgot-password?${q.toString()}`);
                    }}
                  >
                    Forgot password?
                  </button>
                </div>

                <>
                  <Button type="submit" disabled={isLoading} className="w-full">
                    {isLoading ? (
                      <>
                        <Loader2 size={20} className="animate-spin" /> &nbsp;
                      </>
                    ) : (
                      <>Login</>
                    )}
                  </Button>
                </>
              </form>
            </Form>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default SignIn;
