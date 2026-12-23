import { useSyncExternalStore } from "react";
// next/navigation outside the application router for screens that keep their state in the address: as in Next.js,
// history.pushState and history.replaceState reach useSearchParams (guide «Linking and Navigating», Native History API).
const CHANGED = "address-changed";
for (const method of ["pushState", "replaceState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args: Parameters<History["pushState"]>) => { original(...args); window.dispatchEvent(new Event(CHANGED)); };
}
const subscribe = (listener: () => void) => {
  window.addEventListener(CHANGED, listener); window.addEventListener("popstate", listener);
  return () => { window.removeEventListener(CHANGED, listener); window.removeEventListener("popstate", listener); };
};
export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search));
export const usePathname = () => useSyncExternalStore(subscribe, () => window.location.pathname);
export function redirect(href: string): never { throw new Error(`REDIRECT:${href}`); }
export const useRouter = () => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {}, forward: () => {}, prefetch: () => {} });
