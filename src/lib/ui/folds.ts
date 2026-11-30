// Folding blocks (owner decision of 30.11.2026, design step 2). A block is folded or open by default; when a person
// changes it, the choice is remembered on this device (owner decision: per device, like the theme) in one cookie,
// as the blocks that differ from their default: "batch.regrades:1|dash.cash.ok:0". A block is named by its kind,
// never by a record, so the cookie stays small and names no data. Nothing else from the cookie reaches the page.
export const FOLDS_COOKIE = "nexus-folds";
const ID = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+){0,3}$/;
const MAX_ENTRIES = 60;

export type FoldState = ReadonlyMap<string, boolean>;

export function validFoldId(id: string) {
  return id.length <= 48 && ID.test(id);
}

export function parseFolds(value: string | null | undefined): Map<string, boolean> {
  const state = new Map<string, boolean>();
  for (const entry of (value ?? "").split("|").slice(0, MAX_ENTRIES)) {
    const [id, flag, extra] = entry.split(":");
    if (extra === undefined && validFoldId(id ?? "") && (flag === "1" || flag === "0")) state.set(id, flag === "1");
  }
  return state;
}

export function serializeFolds(state: FoldState): string {
  return [...state].slice(-MAX_ENTRIES).map(([id, open]) => `${id}:${open ? 1 : 0}`).join("|");
}

/** Whether a block is open: the remembered choice of this device, else its default. */
export function foldOpen(state: FoldState | undefined, id: string, defaultOpen: boolean) {
  return state?.get(id) ?? defaultOpen;
}

/** The state after a person opened or folded a block: a choice equal to the default is forgotten. */
export function rememberFold(state: FoldState, id: string, open: boolean, defaultOpen: boolean): Map<string, boolean> {
  const next = new Map(state);
  next.delete(id);
  if (validFoldId(id) && open !== defaultOpen) next.set(id, open);
  return next;
}

export function foldsCookie(state: FoldState, secure: boolean) {
  return `${FOLDS_COOKIE}=${serializeFolds(state)}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`;
}
