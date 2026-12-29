import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { list, read } from "./files.ts";
import { brokenLinks } from "./links.ts";

// «Открыть прогноз» led to /forecasts?id=…, the page reads ?forecast=…: it opened the newest one instead (08.11.2026).
describe("links inside the application", () => {
  it("lead to pages it has, with the parameters they read", () => {
    const sources = new Map(list("src", /\.tsx?$/).map(path => [path, read(path)]));
    // Here «tab» only carries the «?» for what is added after it; the lists have no tabs.
    const known = ["src/app/inventory/actions.ts /inventory?tab=main", "src/app/warehouses/actions.ts /warehouses?tab=main"];
    const found = brokenLinks(sources).map(line => ({ line, key: line.replace(/^([^:]+):\d+: (\S+).*$/, "$1 $2") }));
    assert.deepEqual(found.filter(({ key }) => !known.includes(key)).map(({ line }) => line), []);
    assert.deepEqual(known.filter(key => !found.some(entry => entry.key === key)), [], "исправлено: уберите строку из списка");
  });
  it("are told apart from right ones", () => {
    const page = (type: string) => `export default async function Page({ searchParams }: { searchParams: Promise<${type}> }) { return null; }`;
    const sources = new Map([
      ["src/app/forecasts/page.tsx", page("{ forecast?: string }")], ["src/app/(shell)/orders/[id]/page.tsx", page("Filters")],
      ["src/app/reports/page.tsx", `import { period } from "@/lib/period"; ${page("Record<string, string | undefined>")}`], ["src/lib/period.ts", "export const period = (all: Record<string, string>) => all.from;"],
      ["src/links.tsx", "const a = [`/forecasts?forecast=${id}`, `/orders/${id}?tab=main#top`, '/reports?from=1', '/api/', `/forecasts${query}`, '/elsewhere/x'];"],
      ["src/broken.tsx", "const a = [`/forecasts?id=${id}`, '/reports?until=1', `/orders/${id}/print`];"],
    ]);
    sources.set("src/app/(shell)/orders/[id]/page.tsx", `type Filters = { tab?: string };${page("Filters")}`);
    assert.deepEqual(brokenLinks(sources), [
      "src/broken.tsx:1: /forecasts?id=… — страница не читает «id»", "src/broken.tsx:1: /reports?until=1 — страница не читает «until»", "src/broken.tsx:1: /orders/…/print — такой страницы нет",
    ]);
  });
});
