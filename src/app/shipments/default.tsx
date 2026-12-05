import { notFound } from "next/navigation";

// The pages' slot of src/app/shipments/layout.tsx where only the panel's catch-all matches: /shipments/[id]/report/export
// is a route handler, not a page. Next renders no page for such an address, as before the panel: 404.
export default function NoPage() {
  notFound();
}
