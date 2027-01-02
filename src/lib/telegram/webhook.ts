// The bot on the site (owner request 02.01.2027): Telegram itself calls Nexus with every message, so the bot answers
// without a process on somebody's computer. Pure module: the processing and the background are injected.
//
// Rules:
// - Only Telegram may call: it repeats a secret that only Nexus and the Bot API know (secret_token of setWebhook).
// - Telegram repeats an update until it gets 200. The answer is 200 as soon as the update is claimed in the database;
//   the work goes on after it. Not claimed (the database is down) is 503: nothing ran and Telegram brings it again.
// - What can never be processed (another kind of update, a broken or oversized body) is 200 too, or it would come back.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { TelegramClient } from "./client.ts";
import { workerUpdate } from "./protocol.ts";

export const WEBHOOK_PATH = "/api/telegram/webhook";
/** A text message is at most 4096 characters; the rest is the quoted message and formatting. */
export const MAX_UPDATE_BYTES = 256_000;

/** Derived from the worker secret: no new setting, and Telegram never learns the secret of the internal routes. */
export function webhookSecret(workerSecret: string): string {
  return createHmac("sha256", workerSecret).update("nexus-telegram-webhook-v1").digest("hex");
}

export function sameSecret(given: string | null, expected: string): boolean {
  const left = Buffer.from(given ?? ""), right = Buffer.from(expected);
  return right.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The public address Telegram is told to call, from the settings of the server only and never from a request: APP_ORIGIN
 * (the links of e-mails), NEXUS_PUBLIC_URL (the links of notifications), else the production domain Vercel reports, which is
 * the same in a preview deployment. Telegram calls https only, so localhost is null.
 */
export function webhookUrl(env: Readonly<Record<string, string | undefined>>): string | null {
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const base = [env.APP_ORIGIN, env.NEXUS_PUBLIC_URL, vercel && `https://${vercel}`].map(address => address?.trim().replace(/\/+$/, "")).find(address => address && /^https:\/\/(?=[^/]*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(address));
  return base ? base + WEBHOOK_PATH : null;
}

export type BotConnection =
  /** site: Telegram calls this Nexus; other: another address; none: nobody is called; unknown: Telegram did not answer. */
  | { state: "site" | "other"; waiting: number; host: string; error: { at: string; text: string } | null }
  | { state: "none" | "unknown" };

export async function botConnection(bot: Pick<TelegramClient, "call">, expected: string | null): Promise<BotConnection> {
  try {
    const info = await bot.call("getWebhookInfo", {}, { timeoutMs: 4_000 }) as { url?: unknown; pending_update_count?: unknown; last_error_date?: unknown; last_error_message?: unknown } | null;
    if (typeof info?.url !== "string") return { state: "unknown" };
    if (!info.url) return { state: "none" };
    const at = Number(info.last_error_date);
    return {
      state: info.url === expected ? "site" : "other",
      waiting: Number(info.pending_update_count) || 0,
      host: URL.canParse(info.url) ? new URL(info.url).host : "—",
      error: Number.isSafeInteger(at) && at > 0 ? { at: new Date(at * 1000).toISOString(), text: String(info.last_error_message ?? "").slice(0, 200) } : null,
    };
  } catch { return { state: "unknown" }; }
}

/** Questions sent while nobody answered are dropped: a late answer to an old question costs money and confuses. */
export async function connectBot(bot: Pick<TelegramClient, "call">, url: string, workerSecret: string): Promise<boolean> {
  await bot.call("setWebhook", { url, secret_token: webhookSecret(workerSecret), allowed_updates: ["message"], max_connections: 10, drop_pending_updates: true });
  return (await botConnection(bot, url)).state === "site";
}

export async function disconnectBot(bot: Pick<TelegramClient, "call">): Promise<void> {
  await bot.call("deleteWebhook", { drop_pending_updates: false });
}

export type WebhookDeps = {
  /** null while Telegram is not configured on the server. */
  workerSecret: string | null;
  /** Calls `claimed` once the update belongs to this request; rejects before that only if nothing ran. */
  process: (update: unknown, claimed: () => void) => Promise<void>;
  /** Keeps the work alive after the answer. */
  defer: (work: Promise<void>) => void;
};

export async function handleTelegramWebhook(request: Request, deps: WebhookDeps): Promise<Response> {
  const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (!deps.workerSecret || !sameSecret(request.headers.get("x-telegram-bot-api-secret-token"), webhookSecret(deps.workerSecret))) return answer(403);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_UPDATE_BYTES) return answer(200);
  let update: ReturnType<typeof workerUpdate> = null;
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) <= MAX_UPDATE_BYTES) update = workerUpdate(JSON.parse(text));
  } catch { /* a broken body: nothing to process */ }
  if (!update?.message) return answer(200);
  let claimed = () => {};
  const accepted = new Promise<void>(resolve => { claimed = resolve; });
  const work = deps.process(update, claimed);
  try { await Promise.race([accepted, work]); } catch { return answer(503); }
  deps.defer(work.catch(() => undefined));
  return answer(200);
}
