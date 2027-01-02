import { PendingSubmitButton } from "@/components/pending-submit-button";
import { connectTelegramToSite, disconnectTelegramFromSite } from "@/app/assistant/telegram/actions";
import type { BotConnection } from "@/lib/telegram/webhook.ts";

const moment = (value: string) => new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Almaty" }).format(new Date(value));

/** Whether the bot answers and where; the administrator (integrations.manage) switches it to the site. */
export function TelegramConnection({ connection, host, canManage }: { connection: BotConnection; host: string | null; canManage: boolean }) {
  const { state } = connection;
  return <section className="panel admin-section"><h2>Работа бота</h2>
    {state === "site" && <p>✓ Бот работает на сайте круглосуточно. Компьютер держать включённым не нужно.</p>}
    {state === "none" && <p className="setup-notice">Бот не подключён к сайту: он отвечает, только пока на компьютере запущены Nexus и программа бота.{!canManage && " Подключить бота к сайту может администратор."}</p>}
    {state === "other" && <p className="setup-notice">Бот подключён к другому адресу: {connection.host}. Вопросы приходят туда, а не на этот сайт.</p>}
    {state === "unknown" && <p className="setup-notice">Telegram сейчас не ответил, состояние бота неизвестно. Обновите страницу чуть позже.</p>}
    {canManage && "error" in connection && connection.error && <p className="form-help">Последняя ошибка доставки по данным Telegram, {moment(connection.error.at)}: {connection.error.text || "без описания"}. Ждут доставки: {connection.waiting}.</p>}
    {canManage && state !== "unknown" && (host ? <>
      {state !== "site" && <p className="form-help">После подключения бот отвечает через {host}. Вопросы, присланные раньше, он пропустит: их нужно задать заново. Программа бота на компьютере больше не понадобится.</p>}
      <div className="topbar-actions">
        <form action={connectTelegramToSite}><PendingSubmitButton pendingText="Подключаем…" className={state === "site" ? "ghost" : "primary"} type="submit">{state === "site" ? "Подключить заново" : "Подключить бота к сайту"}</PendingSubmitButton></form>
        {state === "site" && <form action={disconnectTelegramFromSite}><PendingSubmitButton pendingText="Отключаем…" className="ghost" type="submit">Отключить бота от сайта</PendingSubmitButton></form>}
      </div>
    </> : <p className="form-help">Подключить бота можно только на сайте с публичным адресом https. На сервере его задаёт переменная APP_ORIGIN.</p>)}
  </section>;
}
