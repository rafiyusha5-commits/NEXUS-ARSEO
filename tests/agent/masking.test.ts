import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { maskDataText, maskFactText, maskOutgoing, maskReportText, maskSensitive, prepareQuestion, traceExcerpt } from "../../src/lib/agent/masking.ts";

describe("assistant masking", () => {
  it("masks identity documents, IIN, passports and phones in the question", () => {
    const { text, masked } = maskSensitive("Водитель: удостоверение № 045678912, ИИН 900101300123, паспорт N12345678, тел. +7 701 555 44 33");
    assert.doesNotMatch(text, /045678912|900101300123|12345678|555 44 33/);
    assert.ok(masked >= 4);
  });

  it("masks a bare 9-digit ID card number and a 12-digit IIN without keywords", () => {
    assert.doesNotMatch(maskSensitive("номер 045678912").text, /045678912/);
    assert.doesNotMatch(maskSensitive("клиент 900101300123").text, /900101300123/);
  });

  it("masks document numbers and IIN written with spaces or hyphens", () => {
    for (const value of ["045 678 912", "045-678-912", "900101 300123", "900 101 300 123"]) {
      assert.doesNotMatch(maskSensitive(`номер ${value}`).text, new RegExp(value.replace(/ /g, "\\s")), value);
    }
  });

  it("keeps ordinary logistics identifiers", () => {
    const text = maskSensitive("Поставка NAR-2026-0007, автомобиль 123ABC02, 18 паллет").text;
    assert.match(text, /NAR-2026-0007/);
    assert.match(text, /123ABC02/);
    assert.match(text, /18 паллет/);
  });

  it("masks secrets: API keys, bearer tokens, JWT, passwords, connection strings and private keys", () => {
    const input = [
      "sk-proj-abcdefghijklmnopqrstuvwxyz123456",
      "Authorization: Bearer abcdefghijklmnop.qrstuv",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJlc2ln",
      "password=SuperSecret1",
      "postgres://admin:hunter2@db.example.com/nexus",
      "AIzaSyA1234567890abcdefghijklmnopq",
    ].join("\n");
    const { text } = maskSensitive(input);
    for (const secret of ["abcdefghijklmnopqrstuvwxyz123456", "abcdefghijklmnop.qrstuv", "eyJhbGci", "SuperSecret1", "hunter2", "AIzaSyA1234567890"]) {
      assert.ok(!text.includes(secret), `leaked ${secret}`);
    }
  });

  it("removes invisible characters that can hide instructions", () => {
    assert.equal(maskSensitive("а\u200Bб\u202Eв").text, "абв");
  });

  it("masks money in Nexus free text and withholds text with unknown long numbers", () => {
    assert.doesNotMatch(maskDataText("Ждём оплату 15 000 EUR и 2 500,50 ₸") ?? "", /15 000|2 500/);
    assert.doesNotMatch(maskDataText("Связаться 77015554433012") ?? "", /\d{4}/);
    assert.equal(maskDataText("Связаться 0456.78912"), "[текст скрыт: возможны персональные данные]");
    assert.equal(maskDataText("Ждём до 05.10.2026"), "Ждём до 05.10.2026");
    assert.equal(maskDataText(""), null);
    assert.equal(maskDataText("слово ".repeat(60), 50)?.length, 50);
  });

  it("refuses questions that cannot be cleaned safely and never returns the raw text", () => {
    assert.deepEqual(prepareQuestion("   "), { ok: false, code: "QUESTION_EMPTY" });
    assert.deepEqual(prepareQuestion("x".repeat(1001)), { ok: false, code: "QUESTION_TOO_LONG" });
    assert.deepEqual(prepareQuestion("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----"), { ok: false, code: "QUESTION_UNSAFE" });
    assert.deepEqual(prepareQuestion("045678912 045678913 045678914 045678915 045678916 045678917"), { ok: false, code: "QUESTION_UNSAFE" });
    const ok = prepareQuestion("Где водитель с удостоверением 045678912?");
    assert.ok(ok.ok && !ok.text.includes("045678912"));
  });

  it("masks a number split by spaces or hyphens in any grouping and refuses forms it cannot clean", () => {
    for (const value of ["0456 78912", "0456-78912", "04 56 78 912", "0456 - 78912", "0456\u2013789 12", "0456\u00a078912", "045678912345", "\uff10\uff14\uff15\uff16 78912"]) {
      const result = prepareQuestion(`Проверь номер ${value}`);
      assert.ok(result.ok, value);
      assert.ok(result.ok && !/\d/.test(result.text) && result.masked >= 1, `${value} -> ${result.ok ? result.text : ""}`);
    }
    for (const value of ["0456.78912", "0456_78912", "0456/78912", "(0456) 789.12"]) {
      assert.deepEqual(prepareQuestion(`Проверь номер ${value}`), { ok: false, code: "QUESTION_UNSAFE" }, value);
    }
  });

  it("keeps ordinary shipment numbers, plates, dates and quantities in the question", () => {
    const question = "Где поставка NAR-2026-0007 и машина 123ABC02 (прицеп 45AB02)? План 05.10.2026 12:30, 18 паллет, 2026 год";
    assert.deepEqual(prepareQuestion(question), { ok: true, text: question, masked: 0 });
  });

  it("keeps record identifiers (UUID) intact, including all-digit groups", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    assert.equal(maskSensitive(`/shipments/${id}`).text, `/shipments/${id}`);
    assert.deepEqual(prepareQuestion(`Что с ${id}?`), { ok: true, text: `Что с ${id}?`, masked: 0 });
    assert.equal(maskOutgoing(JSON.stringify({ shipment_id: id, query: "0456.78912" })), JSON.stringify({ shipment_id: id, query: "[скрыто]" }));
  });

  it("keeps Nexus identifiers readable in code-built facts while masking personal numbers and money", () => {
    assert.equal(maskFactText("Поставка NAR-2026-0007 · автомобиль № 1"), "Поставка NAR-2026-0007 · автомобиль № 1");
    assert.equal(maskFactText("Плановое прибытие: 05.10.2026"), "Плановое прибытие: 05.10.2026");
    assert.doesNotMatch(maskFactText("Водитель ИИН 900101300123, тел. +7 701 555 44 33, номер 0456 78912"), /900101300123|555 44 33|78912/);
    assert.doesNotMatch(maskFactText("Сумма: 15 000 EUR"), /15 000/);
    assert.equal(maskDataText("Поставка NAR-2026-0007"), "[текст скрыт: возможны персональные данные]", "free text keeps the strict rule");
  });

  it("keeps the trace excerpt short", () => {
    assert.ok(traceExcerpt("слово ".repeat(100)).length <= 120);
  });
});

// 01.01.2027: «Что с заказом SO-2026-900123?» was refused as unsafe: the year and the number make ten digits. Only the
// year of a number that Nexus itself issues is not counted; everything else is checked as before. All values are invented.
describe("numbers issued by Nexus", () => {
  const NUMBERS = ["SO-2026-900123", "IMP-2026-9041", "EXP-2026-9001", "TRF-2026-900001", "NAR-2026-9007", "RT-2026-900005", "GL-2026-900004", "MK-2026-900003", "ST-2026-900002", "LC-2026-90001"];
  const UNSAFE = { ok: false, code: "QUESTION_UNSAFE" };

  it("lets a question with an order, shipment or return number through unchanged", () => {
    for (const number of NUMBERS) {
      const question = `Что с ${number}?`;
      assert.deepEqual(prepareQuestion(question), { ok: true, text: question, masked: 0 });
    }
    for (const question of ["Сравни SO-2026-900123 и SO-2026-900124", "SO-2026-900123, SO-2026-900124: что не отгружено?", "Отгрузили SO-2026-900123 05.10.2026 12:30?", "so-2026-900123 (3 позиции)"]) {
      assert.deepEqual(prepareQuestion(question), { ok: true, text: question, masked: 0 });
    }
  });

  it("reads «СО» typed on a Russian keyboard as the order prefix, so that the order is found", () => {
    assert.deepEqual(prepareQuestion("Что с заказом СО-2026-900123?"), { ok: true, text: "Что с заказом SO-2026-900123?", masked: 0 });
    assert.deepEqual(prepareQuestion("Расход СО-2026"), { ok: true, text: "Расход СО-2026", masked: 0 });
  });

  it("still hides personal numbers written next to an order number", () => {
    const personal = { "удостоверение 045678912": /045678912/, "ИИН 900101300123": /900101300123/, "900101300123": /900101300123/, "+7 701 555 44 33": /555/, "паспорт N12345678": /12345678/, "0456 78912": /78912/ };
    for (const [value, leak] of Object.entries(personal)) for (const question of [`Заказ SO-2026-900123, водитель ${value}`, `Водитель ${value}, заказ SO-2026-900123`]) {
      const result = prepareQuestion(question);
      assert.ok(!result.ok || (!leak.test(result.text) && result.masked >= 1), `${question} -> ${JSON.stringify(result)}`);
      assert.doesNotMatch(maskOutgoing(question), leak);
      assert.doesNotMatch(maskFactText(question), leak);
      assert.doesNotMatch(maskDataText(question) ?? "", leak);
      assert.doesNotMatch(maskReportText(question) ?? "", leak);
    }
  });

  it("hides a personal number joined to an order number by any separator, before or after it", () => {
    const personal = ["045678912", "900101300123", "+7 701 555 44 33", "87015554433", "N12345678", "045-678-912", "0456 78912", "0456.78912", "900101 300123"];
    for (const value of personal) for (const sep of [" ", "-", ".", "/", "_", " - ", ", ", " (", " № ", "\n", "\u00a0", "\u2013"]) for (const text of [`SO-2026-900123${sep}${value}`, `${value}${sep}SO-2026-900123`]) {
      const question = prepareQuestion(text), digits = value.replace(/\D/g, "");
      for (const shown of [question.ok ? question.text : "", maskOutgoing(text), maskFactText(text), maskDataText(text) ?? "", maskReportText(text) ?? ""]) {
        assert.ok(!shown.replace(/\D/g, "").includes(digits), `${JSON.stringify(text)} -> ${JSON.stringify(shown)}`);
      }
    }
  });

  it("does not let an order number carry a longer number", () => {
    for (const value of ["SO-2026-045678-912", "SO-2026-045678 912", "SO-2026-045678.912345", "SO-2026-900101 300123", "SO-2026-0456789", "XX-2026-900123", "SO-1999-900123", "MSO-2026-900123"]) {
      assert.deepEqual(prepareQuestion(`Проверь ${value}`), UNSAFE, value);
      assert.match(maskOutgoing(`Проверь ${value}`), /^Проверь M?[SX][OX]-\[скрыто\]$/, value);
    }
    // These two are recognised as an ID card number and an IIN: hidden, and the rest of the question is answered.
    assert.deepEqual(prepareQuestion("Проверь SO-2026-045678912"), { ok: true, text: "Проверь SO-2026-[скрыт номер документа]", masked: 1 });
    assert.deepEqual(prepareQuestion("Проверь SO-900101-300123"), { ok: true, text: "Проверь SO-[скрыт ИИН]", masked: 1 });
    assert.match(maskSensitive("удостоверение SO-2026-045678").text, /скрыт номер документа/, "a number named as an ID card stays hidden");
  });

  it("hides a passport typed in lower case or glued to a word; container numbers stay", () => {
    for (const value of ["n83547375", "N83547375", "водительN83547375", "водительN 83547375", "ab8354737"]) {
      const result = prepareQuestion(`Заказ SO-2026-900123, водитель ${value}`);
      assert.ok(result.ok && !/8354737/.test(result.text) && result.text.includes("SO-2026-900123"), JSON.stringify(result));
    }
    for (const text of ["SO-2026-900123N12345678", "N12345678SO-2026-900123"]) assert.deepEqual(prepareQuestion(text), UNSAFE, text);
    for (const text of ["Где контейнер MSKU1234567?", "где контейнер msku1234567", "Оплатили 1500000 тенге", "в 1500000 тенге", "машина 123ABC02", "товар FZ-001234"]) {
      assert.deepEqual(prepareQuestion(text), { ok: true, text, masked: 0 });
    }
  });

  it("keeps the number in what is sent back to the model, also next to hidden ones", () => {
    const call = JSON.stringify({ section: "sales", query: "SO-2026-900123" });
    assert.equal(maskOutgoing(call), call);
    assert.equal(maskOutgoing("SO-2026-900123, затем 0456.78912"), "SO-2026-900123, затем [скрыто]");
    assert.equal(maskFactText("Заказы · SO-2026-900123"), "Заказы · SO-2026-900123");
  });

  it("shows a field that holds nothing but the number; free text keeps the strict rule", () => {
    for (const number of NUMBERS) assert.equal(maskDataText(number), number);
    for (const text of ["Заказ SO-2026-900123", "SO-2026-900123 5", "SO-2026-9001234"]) assert.equal(maskDataText(text), "[текст скрыт: возможны персональные данные]", text);
  });

  it("shows the number inside a text that Nexus builds for a report, and nothing longer", () => {
    for (const number of NUMBERS) for (const text of [number, `Отгрузка по заказу ${number}`, `${number}, ${number}`, `Сеть Б (${number})`]) assert.equal(maskReportText(text), text);
    for (const text of ["Заказ SO-2026-9001234", "Заказ SO-2026-045678-912", "Заказ SO-2026-045678 912", "Заказ SO-2026-900101 300123"]) {
      assert.doesNotMatch((maskReportText(text) ?? "").replace(/\D/g, ""), /045678|900101|9001234/, text);
    }
    assert.match(maskReportText("удостоверение SO-2026-045678") ?? "", /скрыт/);
    assert.equal(maskReportText(null), null);
  });

  it("knows every kind of number the database issues", () => {
    const root = new URL("../../supabase/migrations/", import.meta.url), issued = new Set<string>();
    for (const file of readdirSync(root)) for (const [, format, joined, byType] of readFileSync(new URL(file, root), "utf8").matchAll(/format\('([A-Z]{2,4})-%s-%s'|'([A-Z]{2,4})-'\s*\|\|\s*(?:v_year|to_char\(now\(\), ?'YYYY'\))|when '(?:import|export|domestic_transfer)' then '([A-Z]{2,4})'/g)) issued.add(format ?? joined ?? byType);
    assert.ok(issued.size >= 10, [...issued].join());
    for (const prefix of issued) assert.ok(NUMBERS.some(number => number.startsWith(`${prefix}-`)), `a new kind of number, ${prefix}-: add it to NEXUS_NUMBER in masking.ts and to this test`);
  });
});
