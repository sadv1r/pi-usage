# pi-usage

Account balances, subscription quotas, and per-model session costs for the [Pi coding agent](https://pi.dev).

Run `/usage` to toggle a compact balance status line at the bottom of the UI. Run `/usage query` to view account details and per-model session usage in a scrollable panel.

- Reuses Pi authentication automatically and supports multiple accounts, credentials from dedicated environment variables, and declarative HTTP JSON queries.
- Distinguishes monetary balances, API key budgets, subscription quotas, and estimated session costs.
- Queries on demand and in response to events. It does not call models, poll, or write results to the session or model context.
- Applies one overall timeout per account and queries up to four accounts concurrently. Raw responses and exceptions that may contain credentials are never displayed.

**Requirements: Pi >= 1.5.0 and Node.js >= 22.19.** This package targets the `@earendil-works` distribution. Compatibility with the legacy `@mariozechner` distribution has not been verified.

> Type checks, simulated runtime checks, and package checks have been performed. Provider APIs have not been verified with real accounts. Experimental and private APIs may stop working because of account permissions, region, or server-side changes. Compare results with the provider's official console.

## Installation

Install from npm:

```bash
pi install npm:pi-usage-balances
```

Or install from GitHub:

```bash
pi install git:github.com/pureSaviour/pi-usage
```

Choose one installation method, then restart Pi or run `/reload`. Do not enable another extension that also registers the `/usage` command.

For local development, load the extension temporarily with `pi -e ./src/index.ts`, or install it with `pi install /absolute/path/to/pi-usage`. Pi loads the TypeScript directly; no build step is required.

The npm package is **[`pi-usage-balances`](https://www.npmjs.com/package/pi-usage-balances)**. The `pi-usage` name on npm belongs to another project.

## Commands

| Command | Behavior |
| --- | --- |
| `/usage` | Toggle the status line for the current session; disabled by default |
| `/usage on`, `/usage off` | Explicitly enable or disable the status line |
| `/usage refresh` | Refresh the enabled status line immediately |
| `/usage query` | Query accounts for the current model in detail |
| `/usage all` | Query every discovered account |
| `/usage <account-id-or-provider-id>` | Query a specific account or provider |
| `/usage list` | List accounts and built-in adapters without making network requests |
| `/usage clear` | Cancel the detailed query and clear its message without disabling the status line |
| `/usage help` | Show help and the effective configuration path |

Detailed results support `↑↓`, `PgUp/PgDn`, and `Home/End`; close them with `Enter/Esc`. Text wraps to the terminal width and is not subject to the 10-line limit of a string widget. RPC returns details through a UI notification. Non-UI mode writes to stderr without mixing text into JSON stdout.

### Status line

```text
DeepSeek · Balance 12.5 CNY
```

The status line shows one account name and its primary balance. If no monetary balance exists, it shows the first quota's remaining percentage or amount. It omits model IDs, timestamps, and duplicate topped-up or granted balance components. It does not replace Pi's default footer. Extensions that fully replace the footer must render Pi extension statuses themselves.

The extension queries immediately when enabled or when the model changes. After a model response finishes, it refreshes only if at least 60 seconds have passed since the previous attempt. It does not poll while idle. Disabling the status line, changing models, or ending the session cancels the relevant request, and late results cannot overwrite newer state.

When multiple query accounts use the same provider, the status line queries only the first matching account. The displayed value is the latest query result, not a live balance. The toggle is not persistent and resets to disabled after a restart, session change, or `/reload`.

### Session costs

Detailed queries show usage from the current session and current branch for accounts confirmed to use API credentials:

- Assistant messages and standalone `usage` entries are grouped by provider and model. Results include cost, call count, and input, output, cache-read, and cache-write tokens.
- Only Pi's recorded `usage.cost.total` is used and displayed in USD. Missing costs are not inferred. Entries such as compaction summaries without a provider and model are excluded.
- By default this is a Pi price-table estimate, **not a provider bill and not an amount that can be subtracted directly from the account balance**. Provider-reported and mixed costs are labeled separately.
- Session usage remains visible when a balance query fails but the API credential type is known. Monetary session usage is not shown for OAuth accounts. Unknown credential types are not guessed.
- Pi does not record which API key handled each call. Multiple API accounts for one provider therefore show the same provider-level session usage; the extension cannot divide costs among those accounts.

Display text removes parenthetical asides. Required cost-source information remains on a separate line.

## Built-in adapters

This table describes the implementation scope. It does not imply that every adapter has been tested with every account type.

| ID | Query result | Main limitation |
| --- | --- | --- |
| `deepseek` | Total, topped-up, and granted balances | API key; currency comes from the provider |
| `openai` | Capability guidance and the official usage page for new ChatGPT Plan Usage credentials | No verified direct quota API; standard OpenAI API keys do not support balance queries |
| `openai-codex` | Primary, secondary, and additional windows plus extra credits | Legacy Codex OAuth; experimental private API |
| `anthropic` | Claude five-hour, weekly, and grouped windows | OAuth with query permission; experimental private API; standard API keys unsupported |
| `github-copilot` | Subscription quota categories returned by the service | Original GitHub OAuth token; experimental private API; custom Enterprise domains require a custom query |
| `kimi-coding` | Five-hour, weekly, monthly, or legacy windows | Kimi Code key or OAuth; experimental API |
| `openrouter` | Account credits and API key budget | Scope depends on permissions; a usable key budget is retained if the credits query fails |
| `moonshotai`, `moonshotai-cn` | Available, cash, and voucher balances | API key; international accounts use USD and China accounts use CNY |
| `zai`, `zai-coding-cn` | Coding Plan window percentages and counts | International and China endpoints; experimental private API; periods are not inferred |
| `minimax`, `minimax-cn` | Current and weekly Coding Plan windows | International and China Coding Plan keys; not the standard API funds balance |
| `vercel-ai-gateway` | Available gateway balance | AI Gateway key |
| `siliconflow` | Total, topped-up, and granted balances | China API key |

**New and legacy OpenAI authentication are not interchangeable.** Tokens from the new `openai` login target `api.openai.com/v1` and cannot query the legacy Codex `wham/usage` endpoint. The extension stops such requests and directs you to [ChatGPT Settings → Usage](https://chatgpt.com/settings/usage). It does not ask you to log in again, exchange the token, or fall back to another account. If legacy Codex is logged in separately, query it explicitly with `/usage openai-codex`. Its windows do not represent the new authorization's quota or message limits for every model on the ChatGPT website.

Google/Gemini, Bedrock, Vertex, Azure, and other providers without built-in adapters return an explicit unsupported result. Inference credentials do not imply organization-level billing permissions. Use a custom HTTP query only for a data source you are authorized to access.

Built-in queries use fixed official endpoints and never derive an endpoint from a model's `baseUrl`. Use a custom query for third-party relays, private deployments, and special domains so that relay keys are not sent to unrelated official APIs.

## Configuration

The extension reads `~/.pi/agent/pi-usage.json` by default, using Pi's `getAgentDir()` to find the agent directory. Set `PI_USAGE_CONFIG` to another trusted file. Relative paths resolve from the process working directory. Project-level configuration is not read.

Configuration is reloaded for every query, so edits do not require `/reload`. See [examples/pi-usage.json](examples/pi-usage.json) for the minimal configuration.

```json
{
  "version": 1,
  "timeoutMs": 15000,
  "disabledProviders": ["google"],
  "accounts": [
    { "id": "deepseek-personal", "provider": "deepseek" },
    {
      "id": "deepseek-work",
      "name": "DeepSeek work account",
      "provider": "deepseek",
      "tokenEnv": "DEEPSEEK_WORK_API_KEY"
    }
  ]
}
```

- `tokenEnv`: when set, only this environment variable is used; Pi authentication is not a fallback. OAuth tokens stored in environment variables are not refreshed.
- `name`: display name. The extension neither reads nor infers the account owner's identity.
- `adapter`: defaults to the provider. A custom Pi provider can select an adapter such as `"adapter": "siliconflow"`.
- `enabled: false`: disables this account.
- `disabledProviders`: disables automatic discovery only. Explicit accounts still follow their own `enabled` setting.
- An explicit account replaces automatic discovery for the same provider, including when the explicit account is disabled. This prevents duplicate queries.
- A current-model query matches only the current provider. It prefers an account whose ID equals the provider ID, then selects all enabled accounts for that provider. An explicit target first matches an exact account ID, then a provider ID.
- IDs must start with a letter or digit. Remaining characters may be letters, digits, underscores, periods, or hyphens. IDs must be unique and cannot use command-reserved words.
- `timeoutMs` defaults to 15000 and accepts integer values from 1000 through 60000. The timeout covers authentication and the account query. Unknown fields are errors. Automatic discovery deduplicates providers, and at most four accounts are queried concurrently.

## Custom HTTP queries

See [examples/custom-http.json](examples/custom-http.json) for a complete example. It is disabled by default; replace its URL and field paths before enabling it. The example domain is not a real service.

```json
{
  "version": 1,
  "accounts": [{
    "id": "my-gateway",
    "provider": "my-gateway",
    "tokenEnv": "MY_GATEWAY_TOKEN",
    "request": {
      "url": "https://gateway.example.com/api/balance",
      "headers": { "Authorization": "Bearer ${token}" }
    },
    "response": {
      "success": { "path": "code", "equals": 0 },
      "metrics": [{
        "kind": "balance",
        "label": "Account balance",
        "remaining": { "path": "data.balance" },
        "unit": { "value": "CNY" }
      }]
    }
  }]
}
```

### Request

- `method` is `GET` or `POST` and defaults to `GET`. A POST `body` is JSON; GET requests cannot have a body.
- Strings in the URL, headers, and JSON body support `${env:NAME}`. `${token}` refers to `tokenEnv` or an explicitly authorized Pi token.
- **Sending a Pi token to a custom endpoint requires `request.usePiAuth: true`; reference `${token}` in the headers yourself.** Pi authentication headers are never copied automatically.
- Instead of Pi authentication or `tokenEnv`, a header may reference an environment variable containing a separate query key or cookie. In that case the extension does not assume the model call used the same credential type.
- HTTPS is required. URLs with a username, password, or fragment are rejected, as are redirects. `allowHttp: true` permits any HTTP endpoint for debugging; never use it to transmit public-network credentials.
- Responses are limited to 1 MiB. One metric mapping may traverse at most 100 items, and one account may define at most 100 metric mappings.

### Response mapping

| Field | Meaning |
| --- | --- |
| `kind`, `label` | Required; `kind` is `balance` or `quota` |
| `itemsPath` | Optional array path; emits one metric per item, with other paths resolved relative to that item |
| `remaining`, `used`, `limit` | Amounts; balances require `remaining` and `unit` |
| `usedPercent`, `remainingPercent` | Percentages where 25 means 25%; `usedPercent` wins when both are present |
| `unit` | Currency or a unit such as `requests`, `tokens`, or `credits` |
| `resetAt`, `resetFormat` | Reset time and format; `auto`, `seconds`, or `milliseconds`; defaults to `auto` |
| `unlimited` | Only the JSON boolean `true` means unlimited |

Each field is either `{ "path": "data.balance" }` or `{ "value": "CNY" }`. Add `scale` to transform a value, such as `0.01` to convert cents to currency units or `100` to convert a ratio to a percentage. Paths support forms such as `data.windows[0].remaining` and the root path `$`. They are not full JSONPath and do not support scripts, expressions, or `eval`.

For quotas with an amount and limit, the extension derives the other amount and percentage when possible. A percentage-only response does not invent an absolute allowance. Zero is valid; a missing field is not zero. A response with no valid metrics is an error, not a successful empty result.

Configure `response.success` to compare application-level status codes strictly before parsing balances. `response.plan` may map a plan name.

## Credentials and privacy

- Pi's public authentication resolver may refresh and save OAuth credentials normally. The extension does not maintain login files. A timeout stops waiting and prevents the query from continuing, but it cannot interrupt an authentication refresh when Pi exposes no cancellation API.
- Copilot is a special case: the extension reads Pi's stored original GitHub OAuth token instead of querying quotas with a short-lived inference token.
- The extension does not scan browser cookies or execute custom shells or scripts. Pi may still run a configured secret-manager key command itself.
- Custom configuration is a sensitive authorization boundary. `usePiAuth`, `tokenEnv`, and environment-variable templates send credentials to the configured destination. Use only trusted endpoints and configuration files.
- Raw responses, HTTP error bodies, and raw authentication or network exceptions are not displayed. Terminal control characters are removed from external display text.
- Results are not persisted with `sendMessage` or `appendEntry`. Terminal recordings, RPC clients, and stderr redirection may still retain displayed content.
- Session usage is read only during an explicit detailed query. Prompts, responses, and tool content are not collected. Closing the session or unloading the extension cancels queries and closes the detail panel.

## Development and release

```bash
npm ci --ignore-scripts
npm run check
npm pack --dry-run
```

The repository contains no real credentials, generated output, or temporary simulation files. Runtime has no additional dependencies; Pi-provided modules are declared as peer dependencies.

Pi's [Package Catalog](https://pi.dev/packages) discovers npm packages with the `pi-package` keyword. The package metadata includes that keyword, the repository URL, and public publishing settings. Publishing to npm does not imply official recommendation or featured placement, and catalog indexing may take time.

Maintainers must enable two-factor authentication before logging in and publishing. Complete npm verification when prompted:

```bash
npm login
npm publish --access public
```

For later releases, update the version in `package.json` and `package-lock.json`, then check, commit, and publish. Published npm versions cannot be overwritten. Installation does not depend on Package Catalog indexing.

## References

- [Pi extension documentation](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [Package distribution documentation](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/packages.md)
- [OpenAI usage tracking](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions#tracking-usage) · [Token audiences and scopes](https://developers.openai.com/siwc/token-sharing-open-source/token-reference)
- [DeepSeek balance API](https://api-docs.deepseek.com/api/get-user-balance) · [Moonshot balance API](https://platform.moonshot.ai/docs/api/balance)
- [OpenRouter key API](https://openrouter.ai/docs/api-reference/api-keys/get-current-key) · [Vercel AI Gateway](https://ai-sdk.dev/providers/ai-sdk-providers/ai-gateway)
- [CodexBar's public provider protocol research](https://github.com/steipete/CodexBar/tree/main/Sources/CodexBarCore/Providers): used only as a reference for protocol and field semantics. This project is an independent implementation and does not depend on CodexBar.

MIT License. See [GLOSSARY.md](GLOSSARY.md) for terminology.
