// Synthetic supplier-style PDFs for tests/document-extraction/pdf-text.test.ts, printed by Chromium (a common PDF
// producer; pdf.js 1.10 inside pdf-parse cannot read pdf-lib output). No real companies, documents or people.
// Regenerate: node tests/fixtures/pdf/make.mjs playwright
import { createRequire } from "node:module";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, "../../../package.json"))(process.argv[2] || "playwright");
const row = cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join("")}</tr>`;
const table = (head, body) => `<table border=1 cellspacing=0 cellpadding=2>${row(head)}${body.map(row).join("")}</table>`;
const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const documents = {
  "plain-two-pages": `<h2>Упаковочный лист / Packing list 2611-07</h2><p>Грузоотправитель: Synthetic Foods GmbH, Hamburg</p>
    ${table(["Партия", "Годен до", "Коробок", "Нетто, кг"], range(40, i => [`2611-01-${String(i).padStart(2, "0")}`, `3${i % 2}.11.2027`, 12 + i, `${(12 + i) * 10},000`]))}
    <p style="page-break-before:always">Итого: 1 580 коробок, 15 800,000 кг. Срок годности — по партиям. № 5 «кавычки» — тире.</p>`,
  "customs-declaration": `<h3>ДЕКЛАРАЦИЯ НА ТОВАРЫ</h3><div style="display:grid;grid-template-columns:repeat(4,170px);gap:2px;font-size:10px">${range(48, i =>
    `<div style="border:1px solid #000;padding:2px"><small>${i + 1}</small> ${["Отправитель/Экспортер", "Получатель", "Код товара", "Вес брутто (кг)", "Таможенная стоимость", "Страна происхождения", "Количество мест", "Описание товара"][i % 8]} ${i % 3 ? "KZ" : "DE"} ${1000 + i * 37}</div>`).join("")}</div>`,
  "bilingual-invoice": `<h3>FAKTURA VAT / INVOICE 26/11/07</h3><p>Sprzedawca / Seller: Synthetic Wafer Sp. z o.o.</p>
    ${table(["Lp.", "Kod EAN", "Nazwa / Description", "Ilość / Qty", "Cena / Price", "Wartość / Amount"], range(14, i => [i + 1, `590${String(1000000000 + i)}`, `Wafel syntetyczny ${i} / Synthetic wafer`, 12 * (i + 1), "2,50", `${30 * (i + 1)},00`]))}`,
  "supplier-layout": `<h3>Trolli GmbH</h3><p>Invoice 4711 &nbsp; Delivery Note 4712</p>
    ${table(["Article", "Description", "Cartons", "Pieces", "Net weight", "Amount EUR"], range(10, i => [`T-${100 + i}`, `Synthetic gummy ${i}`, `${10 + i} CT`, `${(10 + i) * 12} PCS`, `${(10 + i) * 3},000 kg`, `${((10 + i) * 3.5).toFixed(2)}`]))}
    <p>Total cartons 145</p>`,
  "yilmaz-table": `<div style="font-size:9px"><p>YILMAZ FINDIK ENTEGRE SAN. VE TIC. A.S. (synthetic)</p><p>INVOICE NO 2611-07 &nbsp; DATE 28.11.2026</p>
    ${table(["LOT NO", "DESCRIPTION", "QTY", "UNIT", "PRICE", "AMOUNT"], range(8, i => [`2611010${i}-01-07`, "NATURAL HAZELNUT KERNELS 13-15", "10", "KG", "1.250", "12.500"]))}
    <p>TOTAL 100.000</p></div>`,
  "yilmaz-certificate": `<p>YFE &nbsp; FR.135</p><h3>HAZELNUT CREAM CERTIFICATE OF ANALYSIS</h3>
    ${table(["LOT", "PRODUCTION DATE", "BEST BEFORE DATE", "MOISTURE"], range(6, i => [`2611-0${i}`, "01.11.2026", `3${i % 2}.11.2027`, "1.2 %"]))}`,
  "spaced-and-rotated": `<p style="letter-spacing:3px">Exporter: SYNTHETIC GIDA SAN. VE TİC. A.Ş., Giresun, Türkiye</p>
    <p>${[..."Сертификат соответствия ЕАЭС RU С-TR.АЯ46.В.12345/26"].map((c, i) => `<span style="letter-spacing:${i % 3}px">${c}</span>`).join("")}</p>
    <p style="transform:rotate(-12deg)">Штамп ПРОВЕРЕНО</p><p>ﬁnal ﬂavour; ＡＢＣ１２３; Ağırlık toplamı</p>`,
};
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, html] of Object.entries(documents)) {
  await page.setContent(`<html lang="ru"><meta charset="utf-8"><body style="font-family:'DejaVu Sans',Arial,sans-serif;font-size:11px;margin:0">${html}</body></html>`);
  await writeFile(join(here, `${name}.pdf`), await page.pdf({ format: "A4", margin: { top: "20px", left: "20px", right: "20px", bottom: "20px" } }));
}
await browser.close();
console.log(`wrote ${Object.keys(documents).length} PDFs to ${here}`);
