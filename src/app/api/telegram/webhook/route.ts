import { after } from "next/server";
import { TelegramClient } from "@/lib/telegram/client.ts";
import { telegramConfig } from "@/lib/telegram/config.ts";
import { processTelegramUpdate } from "@/lib/telegram/processor";
import { handleTelegramWebhook } from "@/lib/telegram/webhook.ts";

// Called by Telegram with every message while the bot is connected to the site («Ассистент → Telegram»).
// The answer goes out at once, the question is processed after it: below the 75 s deadline of the pipeline.
export const maxDuration = 90;
export async function POST(request: Request) {
  const config = telegramConfig();
  return handleTelegramWebhook(request, {
    workerSecret: config?.secret ?? null,
    process: (update, claimed) => processTelegramUpdate(update, new TelegramClient(config!.token), claimed),
    defer: work => after(() => work),
  });
}
