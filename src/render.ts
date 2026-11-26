import type { Result, Metric, SessionUsage } from "./types.ts";

export function safe(value: string): string {
  // API-controlled text must not inject terminal escapes or additional UI lines.
  return withoutParentheses(value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 350));
}
/** Remove presentation asides, including nested ASCII/full-width parentheses. */
export function withoutParentheses(value: string): string {
  let previous: string;
  do {
    previous = value;
    value = value.replace(/\([^()]*\)|（[^（）]*）/g, "");
  } while (value !== previous);
  return value.replace(/(\S)[ \t]{2,}/g, "$1 ").trimEnd();
}
const number = (n: number, digits = 4) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
const cost = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });

/** Minimal footer: login/account name plus the primary remaining amount. */
export function renderFooter(result: Result): string {
  const name = safe(result.name).trim().slice(0, 28);
  if (result.status !== "ok") {
    const reason = { unsupported: "direct query unsupported", "missing-auth": "authentication required", error: "query failed" }[result.status];
    return `${name} · ${reason}`;
  }
  const metrics = result.snapshot?.metrics ?? [];
  const balance = metrics.find(m => m.kind === "balance" && m.remaining !== undefined);
  if (balance?.remaining !== undefined) return `${name} · Balance ${number(balance.remaining)}${balance.unit ? " " + safe(balance.unit) : ""}`;
  const quota = metrics.find(m => m.kind === "quota");
  if (quota) {
    if (quota.unlimited) return `${name} · Unlimited`;
    if (quota.usedPercent !== undefined) return `${name} · ${number(Math.max(0, 100 - quota.usedPercent), 1)}% remaining`;
    if (quota.remaining !== undefined) return `${name} · ${number(quota.remaining)}${quota.unit ? " " + safe(quota.unit) : ""} remaining`;
  }
  return `${name} · No remaining allowance reported`;
}

function metricLine(m: Metric): string {
  const parts: string[] = [];
  if (m.unlimited) parts.push("unlimited");
  else {
    if (m.remaining !== undefined) parts.push(`${number(m.remaining)}${m.unit ? " " + safe(m.unit) : ""} remaining`);
    if (m.limit !== undefined) parts.push(`limit ${number(m.limit)}${m.unit ? " " + safe(m.unit) : ""}`);
    if (m.usedPercent !== undefined) {
      const remainingPercent = Math.max(0, 100 - m.usedPercent);
      const filled = Math.max(0, Math.min(16, Math.round(remainingPercent / 100 * 16)));
      parts.push(`[${"█".repeat(filled)}${"░".repeat(16 - filled)}] ${number(remainingPercent)}% remaining · ${number(m.usedPercent)}% used`);
    } else if (m.used !== undefined) parts.push(`${number(m.used)}${m.unit ? " " + safe(m.unit) : ""} used`);
  }
  if (m.resetAt) parts.push(`resets ${new Date(m.resetAt).toLocaleString()}`);
  return `  ${safe(m.label)}: ${parts.join(" · ")}`;
}

function sessionLine(usage: SessionUsage): string[] {
  const source = usage.providerReported ? "provider-reported cost" : usage.models.some(model => model.providerReported)
    ? "mixed Pi price-table estimate and provider-reported cost; not an account bill" : "Pi price-table estimate; not a provider bill";
  if (!usage.calls) return ["  No model calls recorded in this session."];
  const lines = [
    `  Total: ${cost(usage.cost)} USD · ${usage.calls} call${usage.calls === 1 ? "" : "s"} · ${number(usage.totalTokens, 0)} tokens`,
    `  Cost basis: ${source}`,
  ];
  for (const model of usage.models) {
    const tokenParts = [
      `input ${number(model.inputTokens, 0)}`,
      `output ${number(model.outputTokens, 0)}`,
      `cache read ${number(model.cacheReadTokens, 0)}`,
    ];
    if (model.cacheWriteTokens) tokenParts.push(`cache write ${number(model.cacheWriteTokens, 0)}`);
    lines.push(
      `  ${safe(model.model)}: ${cost(model.cost)} USD · ${model.calls} call${model.calls === 1 ? "" : "s"} · ${number(model.totalTokens, 0)} tokens`,
      `    ${tokenParts.join(" · ")}${model.providerReported ? " · includes provider-reported cost" : ""}`,
    );
  }
  return lines;
}

export function renderResults(results: Result[]): string[] {
  const lines = ["pi-usage · Account balances / subscription quotas / session usage"];
  for (const result of results) {
    const auth = result.auth === "api" ? "API authentication" : result.auth === "oauth" ? "subscription authentication" : undefined;
    lines.push("", `${safe(result.name)}${auth ? " · " + auth : ""}${result.snapshot?.plan ? " · " + safe(result.snapshot.plan) : ""}`);
    if (result.status !== "ok") {
      const status = { unsupported: "Unsupported", "missing-auth": "Credentials required", error: "Query failed" }[result.status];
      lines.push(`  ${status}: ${safe(result.message ?? "")}`);
    } else {
      lines.push(...result.snapshot!.metrics.map(metricLine));
      for (const note of result.snapshot!.notes ?? []) lines.push(`  Note: ${safe(note)}`);
    }
    if (result.sessionUsage) {
      lines.push("", "  Session usage:");
      lines.push(...sessionLine(result.sessionUsage));
    }
    lines.push(`  Queried at: ${new Date(result.checkedAt).toLocaleString()}`);
  }
  return lines.map(withoutParentheses);
}
