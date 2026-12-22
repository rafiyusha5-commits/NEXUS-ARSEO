import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  authorizedSchedule, describeNationalBankLoad, loadNationalBankDays, nationalBankPeriod, parseNationalBankRates,
} from "../../src/lib/finance/national-bank-rates.ts";

const item = (title: string, rate: string, quant = "1") =>
  `<item>\n<fullname>ВАЛЮТА</fullname>\n<title>${title}</title>\n<description>${rate}</description>\n<quant>${quant}</quant>\n<index>UP</index>\n<change>+0.10</change>\n</item>`;
const feed = (date: string, ...items: string[]) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<rates>\n<generator>Test</generator>\n<title>Official exchange rates</title>\n<link>www.example.test</link>\n<description>Official exchange rates</description>\n<date>${date}</date>\n${items.join("\n")}\n</rates>`;
const respond = (body: string, init: ResponseInit = {}) => new Response(body, { status: 200, headers: { "content-type": "text/xml" }, ...init });

describe("National Bank answer", () => {
  it("reads tenge per one unit, dividing by the quantity the bank quotes", () => {
    const xml = feed("22.12.2026", item("AUD", "340.11"), item("EUR", "600.12"), item("RUB", "65,5", "10"), item("KRW", "36.17", "100"));
    assert.deepEqual(parseNationalBankRates(xml, ["EUR", "RUB"], "2026-12-22"), [
      { code: "EUR", rate_date: "2026-12-22", rate: 600.12 }, { code: "RUB", rate_date: "2026-12-22", rate: 6.55 },
    ]);
    assert.deepEqual(parseNationalBankRates(xml, ["KRW"], "2026-12-22"), [{ code: "KRW", rate_date: "2026-12-22", rate: 0.3617 }]);
  });

  it("never files a rate under a day the bank did not name", () => {
    assert.throws(() => parseNationalBankRates(feed("21.12.2026", item("EUR", "600")), ["EUR"], "2026-12-22"), { reason: "other_day" });
    assert.throws(() => parseNationalBankRates(feed("", item("EUR", "600")), ["EUR"], "2026-12-22"), { reason: "unreadable" });
  });

  it("refuses an answer it does not understand instead of guessing", () => {
    const day = "2026-12-22";
    assert.throws(() => parseNationalBankRates("<html><body>Технические работы</body></html>", ["EUR"], day), { reason: "unreadable" });
    assert.throws(() => parseNationalBankRates(feed("22.12.2026"), ["EUR"], day), { reason: "not_published" });
    assert.throws(() => parseNationalBankRates(feed("22.12.2026", item("USD", "520")), ["EUR"], day), { reason: "not_published" });
    for (const [rate, quant] of [["0", "1"], ["-5", "1"], ["1e3", "1"], ["1 200,5", "1"], ["", "1"], ["600", "0"], ["600", ""], ["600", "1.5"]])
      assert.throws(() => parseNationalBankRates(feed("22.12.2026", item("EUR", rate, quant)), ["EUR"], day), { reason: "unreadable" }, `${rate}/${quant}`);
    assert.throws(() => parseNationalBankRates(feed("22.12.2026", item("EUR", "600"), item("EUR", "601")), ["EUR"], day), { reason: "unreadable" });
  });
});

// Shortened answers of nationalbank.kz of 22.12.2026, layout as received.
const REAL = (day: string, body: string) => `<?xml version="1.0" encoding="utf-8"?>
<rates>
    <generator>Alternate RSS Builder</generator>
    <title>Official exchange rates of National Bank of Republic Kazakhstan</title>
    <link>www.nationalbank.kz</link>
    <description>Official exchange rates of National Bank of Republic Kazakhstan</description>
    <copyright>www.nationalbank.kz</copyright>
    <date>${day}</date>
${body}
</rates>`;
const REAL_ITEMS = `
                        <item>
            <fullname>АРМЯНСКИЙ ДРАМ</fullname>
            <title>AMD</title>
            <description>13.01</description>
            <quant>10</quant>
            <index>UP</index>
            <change>+0.03</change>
            </item>
                    <item>
            <fullname>ЕВРО</fullname>
            <title>EUR</title>
            <description>496.42</description>
            <quant>1</quant>
            <index>UP</index>
            <change>+0.25</change>
            </item>
                    <item>
            <fullname>РОССИЙСКИЙ РУБЛЬ</fullname>
            <title>RUB</title>
            <description>5.58</description>
            <quant>1</quant>
            <index></index>
            <change>0.00</change>
            </item>`;

describe("National Bank answer as received on 22.12.2026", () => {
  it("is read, and a day without rates is told from a broken answer", () => {
    assert.deepEqual(parseNationalBankRates(REAL("22.12.2026", REAL_ITEMS), ["AMD", "EUR", "RUB"], "2026-12-22").map((rate) => [rate.code, rate.rate]), [["AMD", 1.301], ["EUR", 496.42], ["RUB", 5.58]]);
    assert.throws(() => parseNationalBankRates(REAL("23.12.2026", "    <info>на выбранную дату информации нет.</info>"), ["EUR"], "2026-12-23"), { reason: "not_published" });
  });
});

describe("National Bank download", () => {
  it("asks for each day over https and keeps the days that came when others fail", async () => {
    const asked: string[] = [];
    const result = await loadNationalBankDays(["2026-12-20", "2026-12-21", "2026-12-22"], ["EUR", "RUB"], async (input) => {
      const url = new URL(String(input)); asked.push(url.href);
      const day = url.searchParams.get("fdate");
      if (day === "20.12.2026") return respond("нет", { status: 503 });
      if (day === "22.12.2026") throw new TypeError("fetch failed");
      return respond(feed("21.12.2026", item("EUR", "598"), item("RUB", "6.4")));
    });
    assert.deepEqual(asked.sort(), ["20", "21", "22"].map((day) => `https://nationalbank.kz/rss/get_rates.cfm?fdate=${day}.12.2026`));
    assert.deepEqual(result.rates.map((rate) => [rate.code, rate.rate_date, rate.rate]), [["EUR", "2026-12-21", 598], ["RUB", "2026-12-21", 6.4]]);
    assert.deepEqual(result.failed, [{ day: "2026-12-20", reason: "unavailable" }, { day: "2026-12-22", reason: "unavailable" }]);
  });

  it("does not read an endless answer or one from another site", async () => {
    const big = await loadNationalBankDays(["2026-12-22"], ["EUR"], async () => respond("x".repeat(600_000)));
    assert.deepEqual(big.failed, [{ day: "2026-12-22", reason: "unreadable" }]);
    const moved = respond(feed("22.12.2026", item("EUR", "600")));
    Object.defineProperty(moved, "url", { value: "https://example.test/rates" });
    assert.deepEqual((await loadNationalBankDays(["2026-12-22"], ["EUR"], async () => moved)).failed, [{ day: "2026-12-22", reason: "unavailable" }]);
  });

  it("stops at its deadline: the days not reached are reported, not lost", async () => {
    // The timer only keeps the test process alive: timeouts of AbortSignal do not.
    const alive = setTimeout(() => {}, 5000);
    const hang: typeof fetch = (_, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const result = await loadNationalBankDays(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-19", "2026-12-18"], ["EUR"], hang, { deadlineMs: 60, requestMs: 1000 });
    clearTimeout(alive);
    assert.equal(result.rates.length, 0); assert.equal(result.failed.length, 5);
  });
});

describe("National Bank period and messages", () => {
  it("accepts up to 31 past days", () => {
    assert.deepEqual(nationalBankPeriod("2026-12-20", "2026-12-22", "2026-12-22"), ["2026-12-20", "2026-12-21", "2026-12-22"]);
    assert.equal(nationalBankPeriod("2026-11-22", "2026-12-22", "2026-12-22").length, 31);
    for (const [from, to] of [["2026-12-22", "2026-12-20"], ["2026-12-22", "2026-12-23"], ["2026-11-21", "2026-12-22"], ["", "2026-12-22"], ["2026-02-30", "2026-03-02"]])
      assert.throws(() => nationalBankPeriod(from, to, "2026-12-22"), { name: "PublicError" }, `${from} ${to}`);
  });

  it("says what was added, what was left alone and which days did not come", () => {
    assert.equal(describeNationalBankLoad({ added: 14, same: 0, different: [] }, []), "Курсы Нацбанка загружены. Новых: 14.");
    assert.equal(describeNationalBankLoad({ added: 0, same: 4, different: [] }, []), "Курсы Нацбанка за эти дни уже есть, новых нет.");
    const text = describeNationalBankLoad(
      { added: 1, same: 0, different: [{ code: "EUR", rate_date: "2026-12-21", saved: 500, bank: 501.2 }] },
      [{ day: "2026-12-22", reason: "not_published" }, { day: "2026-12-19", reason: "unavailable" }],
    );
    assert.match(text, /Новых: 1\./);
    assert.match(text, /EUR за 21\.12\.2026: в Nexus 500, у Нацбанка 501,2/);
    assert.match(text, /не менялся|не менялись/);
    assert.match(text, /Нацбанк ещё не опубликовал: 22\.12\.2026/);
    assert.match(text, /Сайт Нацбанка не ответил: 19\.12\.2026/);
    assert.equal(describeNationalBankLoad({ added: 1, same: 0, different: [] }, [], ["XAF"]), "Курсы Нацбанка загружены. Новых: 1. Нет в списке Нацбанка: XAF.");
  });

  it("does not claim the rates are there when nothing came, and keeps a month of failures short", () => {
    const failed = nationalBankPeriod("2026-11-22", "2026-12-22", "2026-12-22").map((day) => ({ day, reason: "unavailable" as const }));
    assert.equal(describeNationalBankLoad(null, failed, ["EUR"]), "Курсы Нацбанка не загружены. Сайт Нацбанка не ответил: 22.11.2026 — 22.12.2026 (дней: 31). Попробуйте позже или внесите курс вручную.");
    assert.match(describeNationalBankLoad(null, [{ day: "2026-12-22", reason: "unreadable" }]), /не удалось прочитать: 22\.12\.2026/);
  });
});

describe("daily request", () => {
  const secret = "s".repeat(32);
  it("is refused without the secret and while the secret is not set", () => {
    assert.equal(authorizedSchedule(`Bearer ${secret}`, secret), true);
    for (const header of [null, "", secret, `Bearer ${secret}x`, "Bearer ", `bearer ${secret}`]) assert.equal(authorizedSchedule(header, secret), false, String(header));
    assert.equal(authorizedSchedule("Bearer ", ""), false);
    assert.equal(authorizedSchedule("Bearer undefined", undefined), false);
    assert.equal(authorizedSchedule("Bearer short", "short"), false, "a short secret does not switch the schedule on");
  });

  it("is reachable without an employee's session, and only that exact address", () => {
    const { crons } = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
    assert.deepEqual(crons.map((cron: { path: string }) => cron.path), ["/api/finance/national-bank-rates"]);
    const proxy = readFileSync(new URL("../../src/lib/supabase/proxy.ts", import.meta.url), "utf8");
    assert.match(proxy, /pathname === "\/api\/finance\/national-bank-rates"/);
  });
});
