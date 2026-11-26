import { UsageError } from "./types.ts";

const MAX_BYTES = 1024 * 1024;

// Never surface URLs, response bodies, or raw fetch errors: they can contain credentials.
export async function requestJson(url: string, init: RequestInit, signal: AbortSignal, allowHttp = false): Promise<unknown> {
  let target: URL;
  try { target = new URL(url); } catch { throw new UsageError("error", "Invalid query URL."); }
  if (target.username || target.password || target.hash ||
      (target.protocol !== "https:" && !(allowHttp && target.protocol === "http:")))
    throw new UsageError("error", "Query URLs must use HTTPS and cannot contain a username, password, or fragment. HTTP requires explicit allowHttp.");
  try {
    const response = await fetch(target, { ...init, signal, redirect: "error", cache: "no-store" });
    if (!response.ok) {
      await response.body?.cancel();
      const hint = response.status === 401 || response.status === 403
        ? "The query API rejected these credentials. The token type, audience, or query permission may not match; this does not mean Pi's model login has expired."
        : response.status === 429 ? "The query was rate-limited. Try again later."
        : "The query API is unavailable or may have changed.";
      throw new UsageError("error", `HTTP ${response.status}: ${hint}`);
    }
    if (!response.body) throw new UsageError("error", "The query API returned an empty response.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) throw new UsageError("error", "The query response exceeded 1 MiB and was stopped.");
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
    catch { throw new UsageError("error", "The query API did not return valid JSON. It may have returned a login page, or the API may have changed."); }
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError("error", signal.aborted ? "The query timed out or was cancelled." : "Network query failed. Check the network, TLS, proxy, or API redirects.");
  }
}
