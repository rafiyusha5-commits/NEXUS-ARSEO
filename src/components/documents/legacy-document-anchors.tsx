"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { legacyDocumentQuery } from "@/lib/documents/legacy-anchor";

/** Links sent before 22.12.2026 («#document-check» in a Telegram message) open what they named. */
export function LegacyDocumentAnchors({ tabHref, readings }: { tabHref: string; readings: Record<string, string> }) {
  const router = useRouter();
  useEffect(() => {
    const follow = () => {
      const query = legacyDocumentQuery(window.location.hash, readings);
      if (query) router.replace(`${tabHref}&${query}`, { scroll: false });
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
    // The address is followed once per visit: the map of readings changes with every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabHref]);
  return null;
}

/** «/documents#register» — the upload form of the journal before 22.12.2026. */
export function RegisterAnchor({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    if (/^#register(-one)?$/.test(window.location.hash)) router.replace(href, { scroll: false });
    // Once per visit, as above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
