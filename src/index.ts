import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { configPath, loadConfig } from "./config.ts";
import { accountsFor, queryAccounts, selectAccounts } from "./service.ts";
import { UsageStatus } from "./status.ts";
import { emptyUsage, summarizeSessionUsage } from "./session.ts";
import { BUILTINS } from "./providers.ts";
import { renderResults, safe, withoutParentheses } from "./render.ts";
import { showDetails } from "./details.ts";
import { UsageError } from "./types.ts";

const HELP = [
  "pi-usage",
  "/usage                    Toggle the balance status line for this session",
  "/usage on | off           Explicitly enable or disable the status line",
  "/usage refresh            Refresh the enabled status line now",
  "/usage query              Query accounts for the current model in detail",
  "/usage all                Query all configured accounts, up to 4 concurrently",
  "/usage <account/provider> Query a specific account or provider",
  "/usage list               List accounts and built-in adapters",
  "/usage clear              Cancel a detailed query and clear its message",
  "/usage help               Show help and the configuration file path",
  "",
  "The status line is disabled by default and applies only to the current session. It queries when enabled or when the model changes, then refreshes no sooner than 60 seconds after a response finishes.",
  "It makes no model requests, does not poll, and does not persist query results. It does not replace Pi's default footer.",
  "Detailed results appear in a scrollable panel. Use arrows or page keys to scroll and Enter/Esc to close.",
  "RPC returns complete results through a notification. Non-UI mode writes to stderr.",
];
function show(ctx: ExtensionContext, lines: string[]): void {
  lines = lines.map(withoutParentheses);
  if (ctx.mode === "tui") ctx.ui.setWidget("pi-usage", lines);
  else if (ctx.hasUI) ctx.ui.notify(lines.join("\n"), "info");
  else process.stderr.write(lines.join("\n") + "\n");
}
export default function piUsage(pi: ExtensionAPI): void {
  let active: AbortController | undefined;
  let lifetime = new AbortController();
  const status = new UsageStatus();
  pi.on("session_start", (_event, ctx) => {
    lifetime.abort();
    lifetime = new AbortController(); active = undefined;
    status.stop(ctx);
  });
  pi.on("session_shutdown", (_event, ctx) => {
    lifetime.abort(); active = undefined;
    status.stop(ctx);
  });
  // Start async queries without delaying model selection or agent event dispatch.
  pi.on("model_select", (_event, ctx) => { void status.refresh(ctx, true); });
  pi.on("agent_settled", (_event, ctx) => { void status.refresh(ctx); });
  pi.registerCommand("usage", {
    description: "Toggle the balance status line; /usage [on|off|refresh|query|all|account-id|list|help|clear]",
    getArgumentCompletions: prefix => {
      const items = ["on", "off", "refresh", "query", "all", "list", "help", "clear", ...Object.keys(BUILTINS)];
      return items.filter(item => item.startsWith(prefix)).map(value => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const command = args.trim();
      if (!command || command === "on" || command === "off" || command === "refresh") {
        if (!ctx.hasUI) { show(ctx, ["The status line requires an interactive UI. Use /usage query in non-UI mode."]); return; }
        if (command === "refresh") {
          if (!status.enabled) ctx.ui.notify("The balance status line is not enabled. Run /usage first.", "info");
          else void status.refresh(ctx, true);
          return;
        }
        const enabled = command === "on" || (!command && !status.enabled);
        status.setEnabled(ctx, enabled);
        ctx.ui.notify(enabled ? "Balance status line enabled. Run /usage to disable it." : "Balance status line disabled.", "info");
        return;
      }
      if (command === "clear") {
        active?.abort(); active = undefined;
        if (ctx.hasUI) ctx.ui.setWidget("pi-usage", undefined);
        return;
      }
      if (active) {
        if (ctx.hasUI) ctx.ui.notify("pi-usage is already querying. Wait for the current query to finish.", "warning");
        return;
      }
      const controller = new AbortController();
      active = controller;
      const signal = AbortSignal.any([lifetime.signal, controller.signal]);
      try {
        if (command === "help") {
          await showDetails(ctx, [...HELP, "", `User configuration: ${safe(configPath())}`], signal);
          return;
        }
        const config = await loadConfig();
        if (signal.aborted) return;
        if (command === "list") {
          const accounts = accountsFor(config, ctx);
          await showDetails(ctx, ["pi-usage · Accounts", ...accounts.map(a => `  ${safe(a.id)} → ${safe(a.provider)}${a.request ? " · custom HTTP" : BUILTINS[a.adapter ?? a.provider] ? "" : " · no built-in query"}`),
            "", "Built-in adapters; * marks experimental or private query APIs:",
            ...Object.entries(BUILTINS).map(([id, info]) => `  ${id}${info.experimental ? " *" : ""}`),
            "", `Configuration file: ${safe(configPath())}`, "Custom accounts may use different IDs with the same provider."], signal);
          return;
        }
        const selected = selectAccounts(config, ctx, command === "query" ? undefined : command);
        if (!selected.length) {
          show(ctx, ["pi-usage: no queryable accounts. Log in, select a model, or add user-level configuration.", `Configuration file: ${safe(configPath())}`, "Run /usage list to see accounts or /usage help for help."]);
          return;
        }
        show(ctx, [`pi-usage · Querying ${selected.length} account${selected.length === 1 ? "" : "s"}…`]);
        const results = await queryAccounts(selected, config, ctx, signal);
        if (signal.aborted) return;
        if (results.some(result => result.auth === "api")) {
          const usage = summarizeSessionUsage(ctx.sessionManager.getBranch());
          for (const result of results)
            if (result.auth === "api") result.sessionUsage = usage.get(result.provider) ?? emptyUsage();
        }
        await showDetails(ctx, renderResults(results), signal);
      } catch (error) {
        if (!signal.aborted) show(ctx, [`pi-usage: ${safe(error instanceof UsageError ? error.message : "Failed to read configuration or initialize the query. Raw errors are hidden to protect credentials.")}`]);
      } finally { if (active === controller) active = undefined; }
    },
  });
}
