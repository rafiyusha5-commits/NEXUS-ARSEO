import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_SPOKEN, records, speechChunks, spokenAnswer } from "../../src/lib/agent/spoken-answer.ts";
import type { AgentAnswer, VerifiedFact } from "../../src/lib/agent/types.ts";

// The answer read aloud (owner decision of 05.12.2026, docs/ai-assistant.md «Ответ голосом»).
const fact = (subject: string, values: VerifiedFact["values"]): VerifiedFact => ({ subject, values, source: { tool: "get_shipment", row: 0 } });
const answer = (overrides: Partial<AgentAnswer> = {}): AgentAnswer => ({ facts: [], commentary: [], rejected: [], limitations: [], toolsUsed: [], ...overrides });

describe("answer read aloud", () => {
  it("reads the verified data first, as data, then the model's explanation as not checked", () => {
    const text = spokenAnswer(answer({
      facts: [fact("Поставка IMP-2026-0041", [{ field: "status", label: "Статус", value: "В пути" }, { field: "eta", label: "Прибытие", value: "2026-12-09" }])],
      commentary: [{ kind: "explanation", text: "Машина на границе, документы получены" }],
    }));
    assert.equal(text, "Поставка IMP-2026-0041. Статус: В пути; Прибытие: 9 декабря 2026. Пояснение модели, не проверено: Машина на границе, документы получены.");
  });

  it("does not read out contacts, codes or record ids", () => {
    const text = spokenAnswer(answer({ facts: [fact("Контрагент ТОО Альфа", [
      { field: "contact_phone", label: "Телефон", value: "+7 701 000 00 00", kind: "protected" },
      { field: "record_id", label: "Идентификатор записи", value: "11111111-1111-4111-8111-111111111111" },
      { field: "balance", label: "Долг", value: "1 200 000 KZT", kind: "financial" },
    ])] }));
    assert.equal(text, "Контрагент ТОО Альфа. Долг: 1 200 000 KZT.");
    assert.doesNotMatch(text, /701|1111/);
  });

  it("keeps it short: three records, four values each, the rest on the screen", () => {
    const many = Array.from({ length: 7 }, (_, index) => fact(`Поставка ${index + 1}`, Array.from({ length: 6 }, (_, value) => ({ field: `f${value}`, label: `Поле ${value + 1}`, value: `значение ${value + 1}` }))));
    const text = spokenAnswer(answer({ facts: many }));
    assert.match(text, /Поставка 3\./);
    assert.doesNotMatch(text, /Поставка 4|Поле 5/);
    assert.match(text, /Ещё 4 записи — на экране\.$/);
    const long = spokenAnswer(answer({ facts: [fact("Документ", [{ field: "excerpt", label: "Фрагмент", value: "слово ".repeat(400) }])], commentary: [{ kind: "explanation", text: "Пояснение. ".repeat(200) }] }));
    assert.ok(long.length <= MAX_SPOKEN, `${long.length} characters`);
  });

  it("says plainly when there is nothing verified, an operation to confirm, or an incomplete answer", () => {
    assert.equal(spokenAnswer(answer()), "Проверенных данных в ответе нет.");
    assert.equal(spokenAnswer(answer({ commentary: [{ kind: "assumption", text: "Вероятно, речь о вчерашней поставке." }], limitations: ["Показаны первые 20"] })),
      "Проверенных данных в ответе нет. Предположение модели, не проверено: Вероятно, речь о вчерашней поставке. Ответ неполный, подробности на экране.");
    const operation = spokenAnswer(answer({ operationIntent: { kind: "x" } as unknown as AgentAnswer["operationIntent"] }));
    assert.equal(operation, "Предложение операции подготовлено. Проверьте и подтвердите его на экране.");
  });

  it("writes dates the way they are said and drops links and markup", () => {
    const text = spokenAnswer(answer({ facts: [fact("Партия **A-1**", [{ field: "expiry", label: "Годен до", value: "31.01.2027" }, { field: "at", label: "Принята", value: "2026-12-05T08:30:00Z" }])],
      commentary: [{ kind: "explanation", text: "Подробнее: https://example.com/x" }] }));
    assert.equal(text, "Партия A-1. Годен до: 31 января 2027; Принята: 5 декабря 2026. Пояснение модели, не проверено: Подробнее.");
  });

  it("counts records in Russian", () => {
    assert.deepEqual([1, 2, 4, 5, 11, 12, 21, 22, 25, 101, 111].map(records),
      ["1 запись", "2 записи", "4 записи", "5 записей", "11 записей", "12 записей", "21 запись", "22 записи", "25 записей", "101 запись", "111 записей"]);
  });

  it("reads a long text in pieces, at sentence ends where it can", () => {
    const text = `${"Первое предложение здесь. ".repeat(12)}Конец`;
    const chunks = speechChunks(text, 100);
    assert.ok(chunks.every(chunk => chunk.length <= 100), JSON.stringify(chunks));
    assert.ok(chunks.slice(0, -1).every(chunk => chunk.endsWith(".")));
    assert.equal(chunks.join(" "), text.trim());
    assert.deepEqual(speechChunks("Коротко."), ["Коротко."]);
    assert.deepEqual(speechChunks("   "), []);
    assert.ok(speechChunks("а".repeat(500), 100).every(chunk => chunk.length <= 100), "a word longer than a piece is cut");
  });
});
