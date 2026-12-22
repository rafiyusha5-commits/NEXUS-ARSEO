import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAll } from "@/lib/supabase/select-all";
import { linkKey, type JournalDocument, type JournalObject } from "./journal";
import { resolveLinkTargets } from "./link-objects";
import { readingState } from "./todo-list";

type One<T> = T | T[] | null;
const one = <T,>(value: One<T> | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
type Row = { id: string; document_type_id: string; document_number: string | null; title: string; document_date: string | null; valid_until: string | null; status: string;
  archived_at: string | null; created_at: string; original_filename: string | null; mime_type: string | null;
  type: One<{ name_ru: string; code: string; category: string }>; versions: { id: string }[]; links: { entity_type: string; entity_id: string; removed_at: string | null }[] };
type Reading = { document_id: string; document_version_id: string; status: string; source_kind: string };

const COLUMNS = "id,document_type_id,document_number,title,document_date,valid_until,status,archived_at,created_at,original_filename,mime_type,"
  + "type:document_types(name_ru,code,category),versions:document_versions!document_versions_document_id_fkey(id)";

/** Newest first: the reading of the current version wins, otherwise the latest one. */
function journalDocument(row: Row, own: readonly Reading[]): JournalDocument {
  const type = one(row.type), version = row.versions[0]?.id;
  const reading = own.find(item => item.document_version_id === version) ?? own[0];
  return {
    id: row.id, typeId: row.document_type_id, typeName: type?.name_ru ?? "Документ", category: type?.category ?? "other", title: row.title, number: row.document_number, date: row.document_date,
    validUntil: row.valid_until, vehicles: [], rejected: row.status === "rejected", status: row.status, archived: row.archived_at !== null, createdAt: row.created_at, autofilled: [],
    reading: readingState(reading && { status: reading.status, kind: reading.source_kind, current: reading.document_version_id === version }, type?.code, row.mime_type),
    notes: row.original_filename ? [row.original_filename] : [],
    links: row.links.filter(link => !link.removed_at).map(link => ({ type: link.entity_type, id: link.entity_id })),
  };
}

/** Every document of the journal with what it belongs to, read with the employee's own session. */
export async function loadJournal(supabase: SupabaseClient, archive: "active" | "only" | "all"): Promise<{ documents: JournalDocument[]; objects: Map<string, JournalObject> } | null> {
  const [rows, readings] = await Promise.all([
    selectAll((from, to) => {
      let query = supabase.from("documents").select(`${COLUMNS},links:document_links(entity_type,entity_id,removed_at)`).eq("versions.is_current", true);
      if (archive === "active") query = query.is("archived_at", null);
      if (archive === "only") query = query.not("archived_at", "is", null);
      return query.order("created_at", { ascending: false }).order("id").range(from, to).returns<Row[]>();
    }),
    selectAll((from, to) => supabase.from("shipment_source_extractions").select("document_id,document_version_id,status,source_kind").neq("status", "superseded")
      .order("updated_at", { ascending: false }).order("id").range(from, to).returns<Reading[]>()),
  ]);
  if (!rows.data) return null;

  const byDocument = new Map<string, Reading[]>();
  // Without the right to see readings there are none: the journal then says nothing about them.
  for (const reading of readings.data ?? []) byDocument.set(reading.document_id, [...(byDocument.get(reading.document_id) ?? []), reading]);
  const documents = rows.data.map(row => journalDocument(row, byDocument.get(row.id) ?? []));
  return { documents, objects: await loadObjects(supabase, documents.flatMap(document => document.links)) };
}

/** Names of the linked objects. 50 of each kind at a time bounds the length of a request. */
async function loadObjects(supabase: SupabaseClient, links: { type: string; id: string }[]) {
  const byType = new Map<string, string[]>();
  for (const link of new Map(links.map(link => [linkKey(link), link])).values()) byType.set(link.type, [...(byType.get(link.type) ?? []), link.id]);
  const parts = Math.ceil(Math.max(0, ...[...byType.values()].map(ids => ids.length)) / 50);
  const resolved = await Promise.all(Array.from({ length: parts }, (_, part) =>
    resolveLinkTargets(supabase, [...byType].flatMap(([type, ids]) => ids.slice(part * 50, (part + 1) * 50).map(id => ({ entity_type: type, entity_id: id }))))));
  const objects = new Map<string, JournalObject>();
  for (const targets of resolved) for (const [name, target] of targets) {
    const at = name.indexOf(":"), key = linkKey({ type: name.slice(0, at), id: name.slice(at + 1) });
    objects.set(key, { key: target.object?.key ?? key, label: target.object?.label ?? target.label, href: target.href });
  }
  return objects;
}

/** Documents of one object (or of several: an order and its client). Null — they could not be read. */
export async function loadObjectDocuments(supabase: SupabaseClient, links: readonly { type: string; id: string }[]): Promise<JournalDocument[] | null> {
  const types = [...new Set(links.map(link => link.type))], ids = [...new Set(links.map(link => link.id))];
  if (!ids.length) return [];
  const { data: rows } = await selectAll((from, to) => supabase.from("documents").select(`${COLUMNS},links:document_links!inner(entity_type,entity_id,removed_at)`).eq("versions.is_current", true)
    .is("archived_at", null).in("links.entity_type", types).in("links.entity_id", ids).is("links.removed_at", null)
    .order("created_at", { ascending: false }).order("id").range(from, to).returns<Row[]>());
  if (!rows) return null;
  const byDocument = new Map<string, Reading[]>();
  for (let start = 0; start < rows.length; start += 50) {
    const { data } = await selectAll((from, to) => supabase.from("shipment_source_extractions").select("document_id,document_version_id,status,source_kind").neq("status", "superseded")
      .in("document_id", rows.slice(start, start + 50).map(row => row.id)).order("updated_at", { ascending: false }).order("id").range(from, to).returns<Reading[]>());
    for (const reading of data ?? []) byDocument.set(reading.document_id, [...(byDocument.get(reading.document_id) ?? []), reading]);
  }
  return rows.map(row => journalDocument(row, byDocument.get(row.id) ?? []));
}
