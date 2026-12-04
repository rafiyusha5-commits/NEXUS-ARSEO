// Reads the text layer of one PDF in a disposable worker thread (src/lib/document-extraction/pdf-text.ts). A broken or
// hostile file can only use up this worker's memory and time limits; the server process keeps running. The library,
// pdf.js version and text are the same as when the server parsed PDFs itself: pdf-parse 1.1.1 with pdf.js 1.10.100.
// Local only: no network, no credentials.
/* eslint-disable @typescript-eslint/no-require-imports -- Isolated CommonJS worker runs directly in Node. */
const { parentPort, workerData } = require("node:worker_threads");
const nativeRequire = require("node:module").createRequire(require("node:path").join(workerData.base, "package.json"));

// pdf.js 1.x reads its settings from the global PDFJS object. Without eval, PostScript functions in a PDF are
// interpreted instead of compiled with new Function; the text layer does not change.
nativeRequire("pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js");
globalThis.PDFJS.isEvalSupported = false;
const parse = nativeRequire("pdf-parse/lib/pdf-parse.js");

async function read() {
  const pages = [];
  // The text of a page exactly as pdf-parse's own render_page builds it, plus the items the layout readers need.
  const pagerender = async page => {
    const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
    let lastY, text = "";
    for (const item of content.items) {
      if (lastY == item.transform[5] || !lastY) text += item.str;
      else text += "\n" + item.str;
      lastY = item.transform[5];
    }
    pages[page.pageIndex] = content.items.map(item => ({ str: item.str, transform: item.transform, width: item.width }));
    return text;
  };
  // A view of exactly the file, not a copy into Node's shared buffer pool (see pdf-text.ts).
  const { buffer, byteOffset, byteLength } = workerData.bytes;
  const result = await parse(Buffer.from(buffer, byteOffset, byteLength), { version: "v1.10.100", pagerender });
  // A page pdf-parse could not read stays null: its text is "" there as well.
  return { text: result.text, pages: Array.from({ length: result.numrender }, (_, index) => pages[index] ?? null) };
}

read().then(result => parentPort.postMessage(result)).catch(() => parentPort.postMessage({ error: "PDF_UNREADABLE" }));
