import { PDFDocument } from "pdf-lib";

// Pages of a PDF as a PDF of their own («Разделить по страницам», OCR of one page).
//
// The result is the same bytes every time for the same file and pages: `updateMetadata: false` keeps pdf-lib from
// writing the current time (CreationDate, ModDate) and its own name into the new file. A repeated split after a failure
// relies on it: the part it registered before has the same checksum and is found instead of being registered twice.

/** The given pages (numbered from 1) of a PDF as a PDF of their own. */
export async function pdfPages(bytes: Uint8Array, pages: number[]) {
  const source = await PDFDocument.load(bytes);
  const target = await PDFDocument.create({ updateMetadata: false });
  for (const page of await target.copyPages(source, pages.map(number => number - 1))) target.addPage(page);
  return new Uint8Array(await target.save());
}

export async function pdfPageCount(bytes: Uint8Array) {
  return (await PDFDocument.load(bytes)).getPageCount();
}
