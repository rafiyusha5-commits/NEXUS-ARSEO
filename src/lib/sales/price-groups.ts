// «Прайс» by brands (owner decision 23.12.2026, docs/superpowers/specs/2026-12-23-grouped-screens-design.md): what
// public.price_list returned, laid out for the screen. Prices themselves are neither calculated nor changed here.
import { matchesSearch } from "../documents/search.ts";
import { plural } from "../documents/todo-list.ts";
import { currencySign } from "../ui/format.ts";

export type PriceType = { id: string; code: string; name: string; market: string; currency: string; vat_included: boolean; payment_terms: string | null; is_reference: boolean; from_sheet: boolean };
export type Price = { price: string; origin: "calculator" | "manual"; valid_from: string; reason: string | null };
export type PriceLine = { id: string; sku: string; name: string; brand: string | null; brand_known: boolean; prices: Record<string, Price> };
export type PriceGroup = { key: string; name: string; /** The brand of the products is not in the reference book of brands. */ unknown: boolean; lines: PriceLine[] };
export type PriceColumn = { id: string; code: string; label: string; note: string; /** Every price is a whole number: the zeros after the comma are left out. */ whole: boolean };

const MARKETS: Record<string, string> = { KZ: "Казахстан", RU: "Россия", KG: "Кыргызстан" };
const capital = (text: string) => text.charAt(0).toLocaleUpperCase("ru") + text.slice(1);

/** «Казахстан, предоплата» → «Предоплата» and, in small print, «Казахстан, ₸ с НДС». */
export function priceTypeTitle(type: Pick<PriceType, "name" | "market" | "currency" | "vat_included" | "is_reference">): { label: string; note: string } {
  const market = MARKETS[type.market];
  const rest = market && type.name.startsWith(`${market}, `) ? type.name.slice(market.length + 2) : null;
  // Not torn at the end of a line: a currency without its terms says nothing.
  const terms = `${currencySign(type.currency)} ${type.is_reference ? "справочно" : type.vat_included ? "с НДС" : "без НДС"}`.replaceAll(" ", "\u00a0");
  return { label: rest ? capital(rest) : type.is_reference ? type.name.replace(/,\s*справочно$/i, "") : type.name, note: rest ? `${market}, ${terms}` : terms };
}

/** Types of price that at least one product has; an empty one is set in the card of a product. */
export function priceColumns(types: readonly PriceType[], lines: readonly PriceLine[]): PriceColumn[] {
  return types.flatMap(type => {
    const prices = lines.flatMap(line => line.prices[type.code] ?? []);
    return prices.length ? [{ id: type.id, code: type.code, ...priceTypeTitle(type), whole: prices.every(price => Number.isInteger(Number(price.price))) }] : [];
  });
}

/** The date most of the prices start from: written once above the list, and beside a price only when it differs. */
export function commonStart(lines: readonly PriceLine[]): string | null {
  const count = new Map<string, number>();
  for (const line of lines) for (const price of Object.values(line.prices)) count.set(price.valid_from, (count.get(price.valid_from) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? null;
}

const brandKey = (brand: string | null) => (brand ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru");

/** By brand, in alphabetical order, the products without a brand last; inside a brand — by article, as they came. */
export function priceGroups(lines: readonly PriceLine[]): PriceGroup[] {
  const groups = new Map<string, PriceGroup>();
  for (const line of lines) {
    const key = brandKey(line.brand);
    const group = groups.get(key) ?? { key, name: line.brand?.trim().replace(/\s+/g, " ") || "Бренд не указан", unknown: false, lines: [] };
    if (key && !line.brand_known) group.unknown = true;
    group.lines.push(line);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(!a.key) - Number(!b.key) || a.name.localeCompare(b.name, "ru"));
}

export const groupOf = (lines: readonly PriceLine[], productId: string | null) => {
  const line = productId ? lines.find(item => item.id === productId) : undefined;
  return line ? brandKey(line.brand) : null;
};

/** By article, name or brand: every word of the query in any order. */
export function findPrices(lines: readonly PriceLine[], query: string): PriceLine[] {
  return lines.filter(line => matchesSearch(`${line.sku} ${line.name} ${line.brand ?? ""}`, query));
}

export function priceText(value: string | null | undefined, whole = false): string {
  return value == null ? "—" : Number(value).toLocaleString("ru-RU", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 4 });
}

/** The address of the list or of a product over it; the date is kept. */
export function priceHref(date: string | null, product?: string): string {
  const query = new URLSearchParams({ ...(product ? { product } : {}), ...(date ? { date } : {}) }).toString();
  return `/sales/prices${query ? `?${query}` : ""}`;
}

export const productCount = (count: number) => `${count} ${plural(count, "товар", "товара", "товаров")}`;
