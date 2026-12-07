"use client";
import React from "react";
import { useAuthStore } from "~/store/auth-store";
import type { CardCtx } from "~/lib/card-terminal";

/** Who and where for the card terminal calls: this user and store. */
export function useCardCtx(): CardCtx {
  const site_url = useAuthStore((s) => s.site_url);
  const prefix = useAuthStore((s) => s.site_company?.company_prefix);
  const user_id = useAuthStore((s) => s.account?.id);
  const username = useAuthStore((s) => s.account?.user_id);
  const store = useAuthStore((s) => s.account?.default_store);
  return React.useMemo(
    () => ({ url: site_url ?? "", prefix: prefix ?? "", user_id: user_id ?? "", username: username ?? "", store: store ?? "" }),
    [site_url, prefix, user_id, username, store],
  );
}

