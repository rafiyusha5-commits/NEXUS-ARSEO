import Link from "next/link";
import type { ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DocumentActions } from "@/components/documents/document-actions";
import { loadDocumentActions } from "@/lib/documents/load-actions";
import { loadPermissions } from "@/lib/permissions";
import { selectAll } from "@/lib/supabase/select-all";
import { RelatedTable, relatedDay } from "./related-parts";

// The files of an object and of the objects it is linked to, one list, each file once (where it is attached first).
// Read with the employee's rights: without documents.view the list is not shown.

export type FileSource = { entityType: "sale" | "shipment" | "shipment_transport" | "contract"; id: string; label: string; href?: string };

type FileRow = { id: string; title: string; kind: string; date: string | null; created: string; uploader: string | null; source: FileSource };
type LinkRow = { entity_type: string; entity_id: string; document: { id: string; title: string; document_date: string | null; created_at: string; archived_at: string | null; type: unknown; uploader: unknown } };
const one = <T,>(value: T | T[] | null | undefined) => Array.isArray(value) ? value[0] : value ?? undefined;

export async function loadRelatedFiles(supabase: SupabaseClient, sources: readonly FileSource[]) {
  const permissions = await loadPermissions(supabase, ["documents.view", "documents.create"] as const);
  if (!permissions["documents.view"] || !sources.length) return { visible: permissions["documents.view"], canCreate: permissions["documents.create"], rows: [] as FileRow[], actions: {} as Awaited<ReturnType<typeof loadDocumentActions>> };
  const byType = new Map<string, string[]>();
  for (const source of sources) byType.set(source.entityType, [...byType.get(source.entityType) ?? [], source.id]);
  const results = await Promise.all([...byType].map(([type, ids]) => selectAll((from, to) => supabase.from("document_links")
    .select("entity_type,entity_id,document:documents!inner(id,title,document_date,created_at,archived_at,type:document_types(name_ru),uploader:profiles!documents_uploaded_by_fkey(full_name))")
    .eq("entity_type", type).in("entity_id", [...new Set(ids)].slice(0, 100)).is("removed_at", null).is("document.archived_at", null)
    .order("id").range(from, to).returns<LinkRow[]>())));
  const links = results.flatMap(result => result.data ?? []);
  const rows: FileRow[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    for (const link of links.filter(row => row.entity_type === source.entityType && row.entity_id === source.id)
      .sort((a, b) => b.document.created_at.localeCompare(a.document.created_at))) {
      if (seen.has(link.document.id)) continue;
      seen.add(link.document.id);
      rows.push({
        id: link.document.id, title: link.document.title, date: link.document.document_date, created: link.document.created_at,
        kind: one(link.document.type as { name_ru: string } | null)?.name_ru ?? "Документ",
        uploader: one(link.document.uploader as { full_name: string | null } | null)?.full_name ?? null, source,
      });
    }
  }
  return { visible: true, canCreate: permissions["documents.create"], rows, actions: await loadDocumentActions(supabase, rows.map(row => row.id)) };
}

export function RelatedFilesTable({ files, upload }: { files: Awaited<ReturnType<typeof loadRelatedFiles>>; upload?: ReactNode }) {
  if (!files.visible) return <p className="form-help">Файлы видны с правом просмотра документов.</p>;
  return <>
    <RelatedTable head={["Файл", "Вид", "К чему прикреплён", "Дата документа", "Загружен", ""]} empty="Файлов пока нет.">
      {files.rows.map(row => <tr key={row.id}>
        <td><Link href={`/documents/${row.id}`}>{row.title}</Link></td>
        <td><span className="related-tag">{row.kind}</span></td>
        <td>{row.source.href ? <Link href={row.source.href}>{row.source.label}</Link> : row.source.label}</td>
        <td>{relatedDay(row.date)}</td>
        <td>{relatedDay(row.created)}{row.uploader ? ` · ${row.uploader}` : ""}</td>
        <td><DocumentActions document={files.actions[row.id]} hideCard/></td>
      </tr>)}
    </RelatedTable>
    {upload}
  </>;
}
