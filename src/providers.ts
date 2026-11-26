import type { Account } from "./config.ts";
import type { QueryAuth } from "./auth.ts";
import { requestJson } from "./http.ts";
import { array, compact, numeric, object, quota, text, timestamp, UsageError, type Metric, type Snapshot } from "./types.ts";

export const BUILTINS: Record<string, { name: string; experimental?: boolean }> = Object.assign(Object.create(null), {
  deepseek: { name: "DeepSeek" },
  openai: { name: "OpenAI / ChatGPT", experimental: true },
  "openai-codex": { name: "ChatGPT / Codex", experimental: true },
  anthropic: { name: "Anthropic / Claude", experimental: true },
  "github-copilot": { name: "GitHub Copilot", experimental: true },
  "kimi-coding": { name: "Kimi Code", experimental: true },
  openrouter: { name: "OpenRouter" },
  moonshotai: { name: "Moonshot AI" },
  "moonshotai-cn": { name: "Moonshot AI China" },
  zai: { name: "Z.ai Coding Plan", experimental: true },
  "zai-coding-cn": { name: "Zhipu Coding Plan", experimental: true },
  minimax: { name: "MiniMax Coding Plan", experimental: true },
  "minimax-cn": { name: "MiniMax China Coding Plan", experimental: true },
  "vercel-ai-gateway": { name: "Vercel AI Gateway" },
  siliconflow: { name: "SiliconFlow" },
});
const UNSUPPORTED: Record<string, string> = {
  google: "Gemini API keys do not provide account balance or subscription quota queries. Google Cloud billing requires separate permissions.",
  "google-gemini-cli": "Gemini CLI OAuth quota queries are not built in yet. Configure a custom HTTP query instead.",
  "google-antigravity": "Antigravity quota queries are not built in yet. Configure a custom HTTP query instead.",
  "amazon-bedrock": "AWS billing requires separate Cost Explorer permissions. Inference credentials do not represent an account balance.",
  "google-vertex": "Google Cloud billing requires separate permissions and cannot be queried with a model inference key.",
  azure: "Azure subscription billing requires separate Azure management permissions.",
};
export function unsupported(provider: string): never {
  throw new UsageError("unsupported", Object.hasOwn(UNSUPPORTED, provider) ? UNSUPPORTED[provider] : "No built-in account balance or quota query is available. Add a custom HTTP query to the user configuration.");
}
function balance(label: string, value: unknown, unit: string | undefined): Metric | undefined {
  const remaining = numeric(value);
  return remaining === undefined || !unit ? undefined : { kind: "balance", label, remaining, unit };
}
function bearer(auth: QueryAuth, extra: Record<string, string> = {}): Record<string, string> {
  // Do not forward model-specific headers to a different billing host.
  return { Authorization: `Bearer ${auth.token}`, Accept: "application/json", "User-Agent": "pi-usage/0.1.0", ...extra };
}
function requireMetrics(snapshot: Snapshot): Snapshot {
  if (!snapshot.metrics.length) throw new UsageError("error", "The API returned no recognizable balance or quota. This account may not have the quota, or the API response may have changed.");
  return snapshot;
}
function codexWindows(value: unknown, prefix = ""): Metric[] {
  const rate = object(value);
  return compact(["primary_window", "secondary_window"].map((key, i) => {
    const w = object(rate[key]);
    const seconds = numeric(w.limit_window_seconds);
    const label = seconds === 18000 ? "5 hours" : seconds === 604800 ? "Weekly limit" : seconds ? `${seconds / 3600} hours` : i === 0 ? "Primary window (period not reported)" : "Secondary window (period not reported)";
    const reset = timestamp(w.reset_at) ?? (numeric(w.reset_after_seconds) === undefined ? undefined : timestamp(Date.now() + numeric(w.reset_after_seconds)! * 1000, "milliseconds"));
    return quota(`${prefix}${label}`, { usedPercent: numeric(w.used_percent), resetAt: reset });
  }));
}
export async function queryBuiltin(account: Account, auth: QueryAuth, signal: AbortSignal): Promise<Snapshot> {
  const adapter = account.adapter ?? account.provider;
  const get = async (url: string, headers = bearer(auth)) => object(await requestJson(url, { headers }, signal));
  let snapshot: Snapshot;
  switch (adapter) {
    case "deepseek": {
      const data = await get("https://api.deepseek.com/user/balance");
      snapshot = { metrics: compact(array(data.balance_infos).flatMap(value => {
        const row = object(value); const unit = text(row.currency);
        return [balance("Total balance", row.total_balance, unit), balance("Topped-up balance", row.topped_up_balance, unit), balance("Granted balance", row.granted_balance, unit)];
      })), notes: data.is_available === false ? ["The provider marked this account as currently unavailable."] : [] };
      break;
    }
    case "openai":
    case "openai-codex": {
      if (auth.openAIDirect)
        throw new UsageError("unsupported", "Detected a new OpenAI / ChatGPT Plan Usage credential. This token targets api.openai.com and cannot query the legacy Codex wham/usage endpoint. No verified direct quota API is currently available; see https://chatgpt.com/settings/usage. You do not need to log in again. If you separately logged in to legacy Codex, run /usage openai-codex to query its quota; that quota does not represent the new authorization.");
      if (adapter === "openai" && !auth.oauth && !auth.accountId)
        throw new UsageError("unsupported", "OpenAI API keys have no supported balance endpoint. Direct quota queries are also unavailable for new ChatGPT Plan Usage logins; see https://chatgpt.com/settings/usage.");
      const headers = bearer(auth);
      if (auth.accountId) headers["ChatGPT-Account-Id"] = auth.accountId;
      const data = await get("https://chatgpt.com/backend-api/wham/usage", headers);
      const metrics = codexWindows(data.rate_limit);
      for (const entry of array(data.additional_rate_limits)) {
        const row = object(entry);
        metrics.push(...codexWindows(row.rate_limit, `${text(row.limit_name) ?? text(row.metered_feature) ?? "Additional limit"} · `));
      }
      const credits = object(data.credits);
      const credit = quota("Additional credits", { remaining: numeric(credits.balance), unit: "credits", unlimited: credits.unlimited === true });
      if (credit) metrics.push(credit);
      snapshot = { plan: text(data.plan_type), metrics, notes: ["Private API. Shows Codex subscription quotas, not message limits for every model on the ChatGPT website. Missing windows are not assumed to have 100% remaining."] };
      break;
    }
    case "anthropic": {
      if (!auth.oauth && !auth.token.startsWith("sk-ant-oat"))
        throw new UsageError("unsupported", "Standard Anthropic API keys have no balance endpoint. Claude Pro/Max quotas require OAuth credentials with query permissions such as user:profile.");
      const data = await get("https://api.anthropic.com/api/oauth/usage", bearer(auth, { "anthropic-beta": "oauth-2025-04-20" }));
      const metrics = compact(Object.entries(data).filter(([key]) => key === "five_hour" || key.startsWith("seven_day")).map(([key, value]) => {
        const row = object(value);
        return quota(key === "five_hour" ? "5 hours" : key === "seven_day" ? "Weekly limit" : key, { usedPercent: numeric(row.utilization), resetAt: timestamp(row.resets_at) });
      }));
      snapshot = { metrics, notes: ["Private OAuth API. Standard API spending and extra-usage billing are not equivalent to this subscription quota."] };
      break;
    }
    case "github-copilot": {
      const data = await get("https://api.github.com/copilot_internal/user", {
        ...bearer(auth), Authorization: `token ${auth.token}`,
        "Editor-Version": "vscode/1.96.2", "Editor-Plugin-Version": "copilot-chat/0.26.7",
      });
      const metrics = compact(Object.entries(object(data.quota_snapshots)).map(([key, value]) => {
        const row = object(value); const percent = numeric(row.percent_remaining);
        const remaining = numeric(row.remaining); const limit = numeric(row.entitlement);
        // New token-billed seats may still return legacy 0/0/100% placeholders.
        if (row.unlimited !== true && limit === 0 && (remaining ?? 0) === 0) return undefined;
        return quota(key, { unlimited: row.unlimited === true, remaining,
          limit, usedPercent: percent === undefined ? undefined : 100 - percent,
          resetAt: timestamp(data.quota_reset_date), unit: "requests" });
      }));
      if (!metrics.length && data.token_based_billing === true)
        throw new UsageError("unsupported", "This Copilot account uses token billing, and the API returned no usable remaining subscription quota. Legacy quota placeholders were not shown as real allowances.");
      snapshot = { plan: text(data.copilot_plan), metrics, notes: ["Private API. Quota categories are shown as returned. Unlimited usage is not a monetary balance."] };
      break;
    }
    case "kimi-coding": {
      const data = await get("https://api.kimi.com/coding/v1/usages");
      const pools = object(data.usages);
      const metrics = compact(Object.entries(pools).map(([key, value]) => {
        const row = object(value); const ratio = numeric(row.used_ratio);
        const labels: Record<string, string> = { limit_5h: "5 hours", limit_7d: "Weekly limit", limit_month_total: "Total monthly quota", limit_month_code: "Monthly Code usage (shared total quota)" };
        return ratio === undefined ? undefined : quota(labels[key] ?? key, { usedPercent: ratio * 100, resetAt: timestamp(row.reset_time) });
      }));
      if (!metrics.length) {
        const parse = (value: unknown, label: string) => {
          const row = object(value);
          return quota(label, { limit: numeric(row.limit), used: numeric(row.used), remaining: numeric(row.remaining), resetAt: timestamp(row.resetTime ?? row.resetAt ?? row.reset_time ?? row.reset_at) });
        };
        const weekly = parse(data.usage, "Weekly quota"); if (weekly) metrics.push(weekly);
        for (const value of array(data.limits)) {
          const row = object(value); const window = object(row.window);
          const metric = parse(row.detail, `Quota window ${text(window.duration) ?? text(window.timeUnit) ?? ""}`.trim());
          if (metric) metrics.push(metric);
        }
      }
      snapshot = { metrics, plan: text(object(object(data.user).membership).level), notes: ["Kimi Code query API. Both current and legacy response formats are parsed from provider data."] };
      break;
    }
    case "openrouter": {
      const data = object((await get("https://openrouter.ai/api/v1/key")).data);
      const remaining = numeric(data.limit_remaining);
      const metrics: Metric[] = [];
      if (remaining !== undefined) metrics.push({ kind: "quota", label: "API key budget (not account balance)", remaining, used: numeric(data.usage), limit: numeric(data.limit), unit: "USD" });
      const notes: string[] = [];
      // A restricted key can expose its own budget while denying account credits.
      try {
        const credits = object((await get("https://openrouter.ai/api/v1/credits")).data);
        const total = numeric(credits.total_credits); const used = numeric(credits.total_usage);
        if (total !== undefined && used !== undefined) metrics.unshift({ kind: "balance", label: "Account balance", remaining: total - used, unit: "USD" });
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof UsageError)) throw error;
        notes.push("The account credits query failed or lacked permission. Available API key budget data was retained.");
      }
      if (!metrics.length) throw new UsageError("unsupported", "This OpenRouter key returned neither an account balance nor a finite key budget. An unlimited budget does not mean the account has an unlimited balance.");
      snapshot = { metrics, notes };
      break;
    }
    case "moonshotai":
    case "moonshotai-cn": {
      const host = adapter === "moonshotai-cn" ? "https://api.moonshot.cn" : "https://api.moonshot.ai";
      const response = await get(`${host}/v1/users/me/balance`);
      if (response.status === false) throw new UsageError("error", "Moonshot returned an application-level failure.");
      const data = object(response.data);
      const unit = adapter === "moonshotai-cn" ? "CNY" : "USD";
      snapshot = { metrics: compact([balance("Available balance", data.available_balance, unit), balance("Cash balance", data.cash_balance, unit), balance("Voucher balance", data.voucher_balance, unit)]) };
      break;
    }
    case "zai":
    case "zai-coding-cn": {
      const host = adapter === "zai" ? "https://api.z.ai" : "https://open.bigmodel.cn";
      const response = await get(`${host}/api/monitor/usage/quota/limit`);
      if (response.success === false || (response.code !== undefined && ![0, 200, "0", "200"].includes(response.code as string | number)))
        throw new UsageError("error", "The Coding Plan query returned an application-level failure.");
      const metrics = compact(array(object(response.data).limits).map(value => {
        const row = object(value);
        // Do not assume TOKENS_LIMIT always means five hours: weekly/monthly plans also exist.
        const label = `${text(row.type) ?? "Quota"}${row.number !== undefined ? ` · ${String(row.number)}` : ""}${row.unit !== undefined ? ` (unit ${String(row.unit)})` : ""}`;
        return quota(label, { usedPercent: numeric(row.percentage), used: numeric(row.currentValue), limit: numeric(row.usage), remaining: numeric(row.remaining), resetAt: timestamp(row.nextResetTime) });
      }));
      snapshot = { metrics, notes: ["Private Coding Plan API. Provider window types and unit codes are preserved; periods are not inferred."] };
      break;
    }
    case "minimax":
    case "minimax-cn": {
      const host = adapter === "minimax-cn" ? "https://api.minimaxi.com" : "https://api.minimax.io";
      const response = await get(`${host}/v1/api/openplatform/coding_plan/remains`);
      const data = Object.hasOwn(response, "data") ? object(response.data) : response;
      const code = numeric(object(data.base_resp ?? response.base_resp).status_code);
      if (code !== undefined && code !== 0) throw new UsageError("error", "MiniMax returned an application-level failure. Confirm that you are using a Coding Plan key.");
      const metrics = compact(array(data.model_remains).flatMap(value => {
        const row = object(value); const name = text(row.model_name) ?? "Model";
        // Despite the field name, *_usage_count here is REMAINING, not used.
        return [quota(`${name} · Current window`, { remaining: numeric(row.current_interval_usage_count), limit: numeric(row.current_interval_total_count), resetAt: timestamp(row.end_time), unit: "requests" }),
          numeric(row.current_weekly_total_count)! > 0 ? quota(`${name} · Weekly limit`, { remaining: numeric(row.current_weekly_usage_count), limit: numeric(row.current_weekly_total_count), resetAt: timestamp(row.weekly_end_time), unit: "requests" }) : undefined];
      }));
      snapshot = { metrics, plan: text(data.plan_name), notes: ["Private Coding Plan API. This is not the balance of standard MiniMax API funds."] };
      break;
    }
    case "vercel-ai-gateway": {
      const data = await get("https://ai-gateway.vercel.sh/v1/credits");
      snapshot = { metrics: compact([balance("Available balance", data.balance, "USD")]) };
      break;
    }
    case "siliconflow": {
      const response = await get("https://api.siliconflow.cn/v1/user/info");
      if (response.code !== undefined && response.code !== 20000 && response.code !== 0) throw new UsageError("error", "SiliconFlow returned an application-level failure.");
      const data = object(response.data);
      snapshot = { metrics: compact([balance("Total balance", data.totalBalance, "CNY"), balance("Topped-up balance", data.chargeBalance, "CNY"), balance("Granted balance", data.balance, "CNY")]) };
      break;
    }
    default: return unsupported(adapter);
  }
  return requireMetrics(snapshot);
}
