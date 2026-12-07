/** Preserve ERP rejection messages without treating an HTTP 200 as a saved sale. */
export function saleErrorMessage(response: unknown): string {
  if (!response || typeof response !== "object") {
    return "The ERP returned an invalid sale response. Check Transactions before retrying.";
  }
  const data = response as Record<string, unknown>;
  // A POS row can exist even when ERP invoice creation failed. Its receipt
  // reference is useful for investigation, but is not proof of a completed sale.
  const failed = [data.status, data.message, data.Message].some(
    value => typeof value === "string" && value.trim().toLowerCase() === "failed",
  );
  const row = data["0"] && typeof data["0"] === "object"
    ? data["0"] as Record<string, unknown>
    : null;
  if (failed && Number(data.posSaleInsertId) > 0 && String(data.invNo) === "0") {
    const receipt = row?.rcp_no;
    const reference = typeof receipt === "string" || typeof receipt === "number"
      ? `, receipt reference ${receipt}` : "";
    const reason = [data.reason, data.error, data.error_description, data.Message, data.message]
      .find(value => typeof value === "string" && value.trim() && value.trim().toLowerCase() !== "failed");
    return `ERP reported failure after returning POS record ${data.posSaleInsertId}${reference}. No invoice was confirmed.${typeof reason === "string" ? ` ${reason.trim()}` : ""} Check this record in Transactions or with the ERP administrator before retrying; do not take payment again.`;
  }
  for (const key of ["Message", "message", "reason", "error", "error_description"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim() && !["failed", "failure", "error", "success"].includes(value.trim().toLowerCase())) return value.trim();
  }
  if (data.offline) return "The sale has not been confirmed by the ERP. Check your connection and Transactions before retrying.";
  return "The ERP did not confirm the sale. Check Transactions before retrying.";
}

/** Only a confirmed invoice with printable sale data may enter the receipt flow. */
export function isSaleSuccess(response: unknown): response is SalesReceiptInformation {
  if (!response || typeof response !== "object") return false;
  const data = response as Record<string, unknown>;
  const statuses = [data.status, data.message, data.Message]
    .filter((value): value is string => typeof value === "string")
    .map(value => value.trim().toLowerCase());
  if (data.offline || statuses.some(value => ["failed", "failure", "error"].includes(value))) return false;
  if (!statuses.includes("success")) return false;
  if (!["string", "number"].includes(typeof data.invNo) || !String(data.invNo).trim() || String(data.invNo).trim() === "0") return false;
  const row = data["0"] as Record<string, unknown> | undefined;
  if (!row || typeof row !== "object") return false;
  try {
    return typeof row.payments === "string" && Array.isArray(JSON.parse(row.payments)) &&
      typeof row.pitems === "string" && Array.isArray(JSON.parse(row.pitems));
  } catch { return false; }
}
