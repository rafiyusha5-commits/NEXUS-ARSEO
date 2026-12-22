import { test } from "node:test";
import assert from "node:assert/strict";
import { preparationRequest, folderHint, workspacePath, documentActionReturn, createReturn } from "../../src/lib/agent/shipment-workflow.ts";

const id = "00000000-0000-4000-8000-000000000001";
test("preparation is navigation from the employee's request, not posting", () => {
  const result = preparationRequest("Подготовь поставку из папки https://drive.google.com/drive/folders/Synthetic_folder_123. Приёмку пока не проводи");
  assert.equal(result?.href, "/assistant/shipments"); // punctuation is not silently turned into a valid URL
  assert.equal(preparationRequest("Разбери документы поставки из https://drive.google.com/drive/folders/Synthetic_folder_123")?.folder, "Synthetic_folder_123");
  assert.equal(preparationRequest("Создай новую поставку")?.href, "/assistant/shipments");
  for (const text of ["Какие документы есть у поставки?", "Подготовь приёмку поставки по документам", "Подготовь отгрузку поставки", "Проведи продажу", "а".repeat(1001)]) assert.equal(preparationRequest(text), null);
});
test("untrusted URLs and ambiguous folders cannot select a source", () => {
  for (const value of ["https://evil.example/drive/folders/Synthetic_folder_123", "https://drive.google.com.evil.example/drive/folders/Synthetic_folder_123", "https://u:p@drive.google.com/drive/folders/Synthetic_folder_123", "javascript:alert(1)", ["Synthetic_folder_123"]]) assert.equal(folderHint(value), null);
  assert.equal(preparationRequest("Загрузи папки https://drive.google.com/drive/folders/Synthetic_folder_123 https://drive.google.com/drive/folders/Synthetic_folder_456")?.folder, null);
  assert.equal(folderHint("https://drive.google.com/drive/u/0/folders/Synthetic_folder_123?usp=sharing"), "Synthetic_folder_123");
});
test("native redirects remain native; workflow destination is closed and anchored", () => {
  const f = new FormData();
  f.set("return_to", "https://evil.example");
  assert.equal(documentActionReturn(f, id, "success", "done"), `/shipments/${id}?tab=documents&panel=drive&success=done`);
  const items = new FormData(); items.set("return_tab", "items");
  assert.equal(documentActionReturn(items, id, "success", "done", true), `/shipments/${id}?tab=items&success=done#invoice-goods`, "«Прочитать строки» of the goods tab");
  assert.equal(documentActionReturn(items, id, "success", "done"), `/shipments/${id}?tab=documents&panel=drive&success=done`, "only a recognition returns there");
  assert.equal(documentActionReturn(f, id, "success", "done", "check"), `/shipments/${id}?tab=documents&panel=check&check_success=done`);
  // A form of an open document comes back to it; «Всё верно» goes on to the next one, or to the list.
  const doc = "00000000-0000-4000-8000-000000000002", next = "00000000-0000-4000-8000-000000000003";
  const opened = new FormData(); opened.set("doc", doc);
  assert.equal(documentActionReturn(opened, id, "error", "нет", true), `/shipments/${id}?tab=documents&doc=${doc}&source_error=${encodeURIComponent("нет")}`);
  assert.equal(documentActionReturn(opened, id, "success", "done", "check"), `/shipments/${id}?tab=documents&doc=${doc}&check_success=done`);
  assert.equal(documentActionReturn(opened, id, "success", "done", true, next), `/shipments/${id}?tab=documents&doc=${next}&source_success=done`);
  assert.equal(documentActionReturn(opened, id, "success", "done", true, ""), `/shipments/${id}?tab=documents&source_success=done`);
  opened.set("doc", "x&panel=evil");
  assert.equal(documentActionReturn(opened, id, "success", "done", true), `/shipments/${id}?tab=documents&source_success=done`);
  f.set("assistant_workflow", "1");
  assert.equal(documentActionReturn(f, id, "error", "check", true), `/assistant/shipments/${id}?step=review&source_error=check#source-documents`);
  assert.equal(documentActionReturn(f, id, "success", "done", "check"), `/assistant/shipments/${id}?step=review&check_success=done#document-check`);
  assert.equal(documentActionReturn(f, "//evil.example", "success", "done"), "/shipments");
  assert.throws(() => workspacePath("not-an-id"));
  f.set("folder", "https://evil.example");
  assert.equal(createReturn(f, id), `/assistant/shipments/${id}?step=files`);
});
