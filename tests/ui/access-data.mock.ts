// The signed-in employee and the database of a page rendered in a browser test: `window.fixture` holds the rows of the
// tables and the answers of the functions. Filters by equality, null and `contains`, ranges and an order as in the fixture.
type Row = Record<string, unknown>;
declare global { interface Window { fixture: { tables: Record<string, Row[]>; functions: Record<string, unknown>; /** Rights of the employee; every right when left out. */ rights?: string[] } } }

function table(name: string) {
  let rows = window.fixture.tables[name] ?? [];
  const has = (row: Row, column: string, values: unknown[]) => !(column in row) || values.some(value => (row[column] as unknown[]).includes(value));
  const query = {
    select: () => query, order: () => query, limit: () => query, not: (column: string) => { rows = rows.filter(row => row[column] != null); return query; },
    returns: () => query,
    neq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] !== value); return query; },
    eq: (column: string, value: unknown) => { rows = rows.filter(row => !(column in row) || row[column] === value); return query; },
    is: (column: string, value: null) => { rows = rows.filter(row => (row[column] ?? null) === value); return query; },
    contains: (column: string, values: unknown[]) => { rows = rows.filter(row => has(row, column, values)); return query; },
    overlaps: (column: string, values: unknown[]) => { rows = rows.filter(row => has(row, column, values)); return query; },
    range: (from: number, to: number) => { rows = rows.slice(from, Math.min(to + 1, from + 1000)); return query; },
    then: (done: (value: unknown) => unknown, fail?: (reason: unknown) => unknown) => Promise.resolve({ data: rows, error: null, count: rows.length }).then(done, fail),
  };
  return query;
}
const supabase = {
  from: table,
  rpc: async (name: string, args?: { p_codes?: string[] }) => ({ data: name === "my_permissions" ? (args?.p_codes ?? []).filter(code => window.fixture.rights?.includes(code) ?? true) : window.fixture.functions[name] ?? null, error: null }),
};
export async function requirePageUser() { return { profile: { id: "u", full_name: "Проверочный пользователь" }, roles: [], supabase }; }
export const roleLabel = () => "";
