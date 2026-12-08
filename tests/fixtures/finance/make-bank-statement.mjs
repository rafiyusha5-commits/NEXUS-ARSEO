// A synthetic bank statement PDF in the layout of Alatau City Bank (sample of 07.12.2026) for
// tests/finance/bank-statement-pdf.test.ts, printed by Chromium. Made-up owner, accounts, BINs and people; no real data.
// Regenerate: node tests/fixtures/finance/make-bank-statement.mjs playwright
import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, "../../../package.json"))(process.argv[2] || "playwright");

const OWNER_BIN = "990000000099";
const money = cents => `${Math.floor(cents / 100).toLocaleString("ru-RU").replace(/ /g, " ")},${String(cents % 100).padStart(2, "0")}`;
// 30 operations: own deposit and interest, customers' payments, payments to carriers and for services.
const operations = Array.from({ length: 30 }, (_, i) => {
  const kind = i % 5;
  const minute = String(10 + i).padStart(2, "0");
  const base = { date: `0${1 + (i % 7)}.12.2026`, time: `${String(8 + (i % 9)).padStart(2, "0")}:${minute}` };
  if (kind === 0) return { ...base, doc: `00-${130000 + i}`, credit: 1206417 + i, knp: "316", purpose: `Выплата процентов по договору № 777\\0000${i}-26 от 05.01.2026 в размере ${i}.00 KZT. Вкладчик: ТОО «Синтетика»`, name: "ТОО «Синтетика»", bin: OWNER_BIN, bic: "SYNTKZKA", account: `KZ00999SYNTWF00000${String(i).padStart(2, "0")}` };
  if (kind === 1) return { ...base, doc: `${400 + i}`, credit: 1234567890 + i * 100, knp: "710", purpose: `Оплата за товар по счёту SO-2026-0001${String(i).padStart(2, "0")} без НДС`, name: `ТОО «Покупатель ${i}»`, bin: `9900000001${String(i).padStart(2, "0")}`, bic: "SYNBKZKX", account: `KZ00999SYNTCU00000${String(i).padStart(2, "0")}` };
  if (kind === 2) return { ...base, doc: `${1100 + i}`, debit: 27500000 + i, knp: "819", purpose: `Оплата за грузоперевозки Караганда-Алматы согл счета №${30 + i} от 0${1 + (i % 7)}.12.2026г. Прочие платежи по транспортным услугам`, name: `ИП Синтетический перевозчик ${i}`, bin: `8800000001${String(i).padStart(2, "0")}`, bic: "SYNBKZKX", account: `KZ00999SYNTCR00000${String(i).padStart(2, "0")}` };
  if (kind === 3) return { ...base, doc: `${1200 + i}`, debit: 1845000 + i, knp: "859", purpose: `Оплата за услуги согл АВР №${250 + i}. Платежи за профессиональные, научные и технические услуги`, name: `ИП ВЫМЫШЛЕННАЯ ФАМИЛИЯ ИМЯ ОТЧЕСТВО ${i}`, bin: `7700000001${String(i).padStart(2, "0")}`, bic: "SYNTKZKA", account: `KZ00999SYNTSV00000${String(i).padStart(2, "0")}` };
  return { ...base, doc: `00-${140000 + i}`, credit: 1421055308 + i, knp: "322", purpose: "Выплата вклада по Договору № 777\\000001-26 от 05.01.2026. Вкладчик: ТОО «Синтетика»", name: "ТОО «Синтетика»", bin: OWNER_BIN, bic: "SYNTKZKA", account: "KZ00999SYNTDB00000001" };
});
const debit = operations.reduce((sum, op) => sum + (op.debit ?? 0), 0);
const credit = operations.reduce((sum, op) => sum + (op.credit ?? 0), 0);
const opening = 5000000;
const closing = opening + credit - debit;

const cell = (text, style = "") => `<td style="${style}">${text}</td>`;
const rows = operations.map(op => `<tr>${[
  `${op.date}<br>${op.time}`, op.date, op.doc, money(op.debit ?? 0), money(op.credit ?? 0), "0", "0,00", op.knp, op.purpose, op.name, op.bin, op.bic, op.account,
].map(text => cell(text)).join("")}</tr>`).join("");
const headers = ["Дата операции", "Дата<br>отражения<br>по счету", "№ док", "Дебет", "Кредит", "Курс НБ РК", "Эквивалент в теңге<br>по курсу НБ РК", "КНП", "Назначение платежа", "Корреспондент", "БИН/ИИН", "БИК корр.", "Счет"];
const widths = [62, 48, 42, 52, 52, 40, 64, 26, 130, 100, 66, 54, 120];
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><style>
  body { font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 7px; margin: 0 }
  table.ops { border-collapse: collapse; table-layout: fixed; width: 856px }
  table.ops td, table.ops th { border: 1px solid #000; padding: 2px 3px; text-align: left; vertical-align: top; overflow-wrap: anywhere }
  table.ops th { text-align: center; font-weight: bold }
  thead { display: table-header-group } tr { break-inside: avoid }
  .box { border: 1px solid #000; padding: 2px 4px; width: 850px }
</style><body>
  <p style="text-align:right">АО «Alatau City Bank»</p>
  <h2 style="text-align:center;margin:0">ВЫПИСКА</h2>
  <p style="text-align:center">За период с 01.12.2026 по 07.12.2026<br>Дата получения выписки: 07.12.2026 15:12</p>
  <p>Синтетический образец для тестов Nexus: владелец, счета и корреспонденты вымышлены.</p>
  <p><b>Реквизиты:</b><br>Лицевой счет: KZ00999SYNTTB00000001 KZT<br>Клиент: ТОО «Синтетика»<br>ИИН (БИН): ${OWNER_BIN}<br>
    Обороты по кредиту: ${money(credit)}<br>Обороты по дебету: ${money(debit)}</p>
  <div class="box">Входящий остаток: ${money(opening)}</div><div class="box">Эквивалент в теңге по курсу НБ РК: ${money(opening)}</div>
  <div class="box">Исходящий остаток: ${money(closing)}</div><div class="box">Эквивалент в теңге по курсу НБ РК: ${money(closing)}</div>
  <br><table class="ops"><colgroup>${widths.map(width => `<col style="width:${width}px">`).join("")}</colgroup>
    <thead><tr>${headers.map(text => `<th>${text}</th>`).join("")}</tr></thead>
    <tbody>${rows}<tr><td colspan="3"><b>ИТОГО:</b></td>${cell(`<b>${money(debit)}</b>`)}${cell(`<b>${money(credit)}</b>`)}<td colspan="8" style="border:0"></td></tr></tbody>
  </table>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
await writeFile(join(here, "bank-statement-alatau-synthetic.pdf"), await page.pdf({ format: "A4", landscape: true, margin: { top: "20px", left: "20px", right: "20px", bottom: "20px" } }));
await browser.close();
console.log(`wrote bank-statement-alatau-synthetic.pdf: ${operations.length} operations, debit ${money(debit)}, credit ${money(credit)}, closing ${money(closing)}`);
