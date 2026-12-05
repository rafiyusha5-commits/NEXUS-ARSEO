import { useSyncExternalStore } from "react";

// next/navigation outside the application router, for the shipment panel (tests/ui/shipment-side-panel.browser.tsx):
// the address is the browser's, every call of the router is recorded (window.calls), and window.go moves the address as
// the router does after an action's redirect.
declare global { interface Window { calls: string[]; go: (href: string) => void } }
window.calls = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const moved = () => listeners.forEach(listener => listener());
const record = (call: string) => { window.calls.push(call); document.getElementById("calls")!.textContent = window.calls.join("\n"); };
const scroll = (options?: { scroll?: boolean }) => options?.scroll === false ? " noscroll" : "";
window.go = (href: string) => { history.pushState(null, "", href); moved(); };

export function useRouter() {
  return {
    push: (href: string, options?: { scroll?: boolean }) => record(`push ${href}${scroll(options)}`),
    replace: (href: string, options?: { scroll?: boolean }) => { record(`replace ${href}${scroll(options)}`); history.replaceState(null, "", href); moved(); },
    back: () => record("back"), forward: () => {}, refresh: () => {}, prefetch: () => {},
  };
}
export function usePathname() {
  return useSyncExternalStore(subscribe, () => location.pathname);
}
export function useSearchParams() {
  return new URLSearchParams(useSyncExternalStore(subscribe, () => location.search));
}
