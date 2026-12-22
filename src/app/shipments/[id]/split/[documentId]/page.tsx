import Link from "next/link";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { requirePageUser } from "@/lib/auth/access";
import { DOCUMENT_BUCKET } from "@/lib/documents/files";
import { readPages, type PageReading } from "@/lib/documents/page-reading";
import { isUuid } from "@/lib/documents/rules";
import { pagesText, proposedStarts, proposeSplit, SPLIT_KINDS } from "@/lib/documents/split-plan";
import { classifyDocumentText } from "@/lib/google/document-classify";
import { describeOcrConfig, loadOcrConfig } from "@/lib/ocr/config";
import { loadPermissions } from "@/lib/permissions";
import { splitShipmentDocumentAction } from "../../../split-actions";

// «Разделить по страницам» (owner decision 09.12.2026, variant 3Б): some suppliers send the CMR, the invoice and the
// packing list as one scan. Nexus reads each page, proposes where each document starts, and the employee corrects the
// proposal and splits the file. Reading a scan sends each page to the OCR service, so the page may take a minute.
export const maxDuration = 150;

const MAX_PAGES = 20;
const SNIPPET = 180;
type Params = { error?: string };
type Version = { id: string; version_number: number; is_current: boolean; mime_type: string; original_filename: string; storage_path: string };
const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);

export default async function SplitDocumentPage({ params, searchParams }: { params: Promise<{ id: string; documentId: string }>; searchParams: Promise<Params> }) {
  const { id, documentId } = await params; const query = await searchParams;
  if (!isUuid(id) || !isUuid(documentId)) redirect("/shipments");
  const { profile, roles, supabase } = await requirePageUser();
  const back = `/shipments/${id}?tab=documents`;
  const shell = (body: React.ReactNode) => <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="shipments"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Поставка · Документы</p><h1>Разделить файл по страницам</h1></div><div className="topbar-actions"><Link className="ghost button-link" href={back}>К документам поставки</Link></div></header>
    {query.error && <div className="login-error admin-message">{query.error}</div>}
    {body}</section></main>;
  const notice = (text: React.ReactNode) => shell(<div className="setup-notice">{text}</div>);

  const permissions = await loadPermissions(supabase, ["shipments.view", "documents.view", "documents.create", "source_documents.extract"] as const);
  if (Object.values(permissions).some(granted => !granted)) return notice("Разделять файлы может сотрудник с правами на просмотр поставки, загрузку документов и распознавание.");

  const [{ data: shipment }, { data: transports }, { data: document }, { data: splits, error: splitsError }] = await Promise.all([
    supabase.from("shipments").select("id,shipment_number").eq("id", id).maybeSingle(),
    supabase.from("shipment_transports").select("id").eq("shipment_id", id),
    supabase.from("documents").select("id,title,current_version,archived_at,versions:document_versions!document_versions_document_id_fkey(id,version_number,is_current,mime_type,original_filename,storage_path),links:document_links(entity_type,entity_id,removed_at)").eq("id", documentId).maybeSingle(),
    supabase.from("document_splits").select("source_version_id,first_page,last_page,part:documents!document_splits_part_document_id_fkey(id,title)").eq("source_document_id", documentId).order("first_page"),
  ]);
  if (splitsError) return notice("Разделение файлов ещё не подключено: администратору нужно применить миграцию 202612090200_document_splits.sql.");
  if (!shipment) return notice("Поставка недоступна.");
  const transportIds = new Set((transports ?? []).map(row => row.id as string));
  const linked = (document?.links as Array<{ entity_type: string; entity_id: string; removed_at: string | null }> | undefined)?.some(link => !link.removed_at
    && ((link.entity_type === "shipment" && link.entity_id === id) || (link.entity_type === "shipment_transport" && transportIds.has(link.entity_id))));
  if (!document || document.archived_at || !linked) return notice("Документ не найден в этой поставке.");
  const version = (document.versions as Version[]).find(row => row.is_current && row.version_number === document.current_version);
  if (!version) return notice("У документа нет текущей версии файла.");

  const done = (splits ?? []).filter(row => row.source_version_id === version.id);
  if (done.length) return shell(<section className="panel admin-section">
    <p>Файл «{version.original_filename}» уже разделён на {done.length} {done.length < 5 ? "документа" : "документов"}:</p>
    <ul>{done.map(row => { const part = one(row.part as { id: string; title: string } | { id: string; title: string }[] | null); return <li key={row.first_page}>{pagesText({ first: row.first_page, last: row.last_page })}: {part ? <Link href={`/documents/${part.id}`}>{part.title}</Link> : "документ недоступен"}</li>; })}</ul>
    <p className="form-help">Если файл разделён неверно, отправьте в архив неверные части и загрузите новую версию исходного файла — её можно разделить заново.</p>
  </section>);
  if (version.mime_type !== "application/pdf") return notice("Разделить по страницам можно только PDF. Этот файл — изображение или документ другого вида.");

  const { data: blocking } = await supabase.from("shipment_source_extractions").select("status").eq("shipment_id", id).eq("document_version_id", version.id).in("status", ["confirmed", "pending"]);
  if (blocking?.some(row => row.status === "confirmed")) return notice("Распознанные данные этого файла уже подтверждены. Чтобы разделить его, откройте его на вкладке «Документы» и прочитайте заново.");
  if (blocking?.length) return notice("Файл сейчас распознаётся. Дождитесь результата и откройте разделение снова.");

  const { data: file } = await supabase.storage.from(DOCUMENT_BUCKET).download(version.storage_path);
  if (!file) return notice("Не удалось скачать файл. Обновите страницу.");
  const ocr = describeOcrConfig(loadOcrConfig()).enabled;
  let reading: PageReading;
  try { reading = await readPages(new Uint8Array(await file.arrayBuffer()), version.mime_type, { maxPages: MAX_PAGES, ocr, signal: AbortSignal.timeout(120_000) }); }
  catch { return notice("PDF не читается: разделить его нельзя. Проверьте файл и при необходимости загрузите его заново."); }
  if (reading.pageCount < 2) return notice("В файле одна страница — разделять нечего.");
  if (reading.pageCount > MAX_PAGES) return notice(`В файле ${reading.pageCount} страниц. Разделить можно файл до ${MAX_PAGES} страниц.`);

  const { data: types } = await supabase.from("document_types").select("code,name_ru").eq("is_active", true).in("code", [...SPLIT_KINDS]);
  const label = (code: string) => code === "skip" ? "Пропустить страницу" : types?.find(type => type.code === code)?.name_ru ?? code;
  const kinds = SPLIT_KINDS.filter(code => code === "skip" || types?.some(type => type.code === code));
  const pages = Array.from({ length: reading.pageCount }, (_, index) => reading.pages.find(page => page.page === index + 1)?.text ?? null);
  const proposal = proposeSplit(pages.map(text => text ? classifyDocumentText(text)?.code ?? null : null));
  const starts = proposedStarts(proposal);
  const recognised = pages.filter(text => text && classifyDocumentText(text)).length;

  return shell(<section className="panel admin-section">
    <p>Файл «{version.original_filename}» · {reading.pageCount} стр. · поставка {shipment.shipment_number}</p>
    <p className="form-help">{reading.by === "none"
      ? (ocr ? "Текст страниц прочитать не удалось. Укажите вид каждой страницы сами, сверяясь с оригиналом." : "Сканы не читаются: OCR не настроен. Укажите вид каждой страницы сами, сверяясь с оригиналом.")
      : `Nexus определил вид ${recognised} из ${reading.pageCount} страниц. Страница без заголовка относится к документу перед ней. Проверьте предложение по оригиналу.`}{" "}
      <a href={`/documents/${document.id}/download?version=${version.id}`}>Скачать оригинал</a></p>
    <form action={splitShipmentDocumentAction}>
      <input type="hidden" name="shipment_id" value={id}/><input type="hidden" name="document_id" value={document.id}/>
      <input type="hidden" name="version_id" value={version.id}/><input type="hidden" name="page_count" value={reading.pageCount}/>
      <div className="table-wrap"><table className="data-table split-table"><thead><tr><th>Стр.</th><th>Начало текста</th><th>Вид документа</th><th>Новый документ</th></tr></thead><tbody>
        {pages.map((text, index) => <tr key={index}>
          <td>{index + 1}</td>
          <td className="split-snippet">{text ? `${text.replace(/\s+/g, " ").trim().slice(0, SNIPPET)}${text.length > SNIPPET ? "…" : ""}` : <span className="form-help">текст не прочитан</span>}</td>
          <td><select name={`kind:${index + 1}`} defaultValue={proposal[index]} aria-label={`Вид страницы ${index + 1}`}>{kinds.map(code => <option key={code} value={code}>{label(code)}</option>)}</select></td>
          <td>{index === 0 ? <span className="form-help">первая</span> : <label className="split-start"><input type="checkbox" name={`start:${index + 1}`} value="yes" defaultChecked={starts[index]}/> начинается здесь</label>}</td>
        </tr>)}
      </tbody></table></div>
      <p className="form-help">Подряд идущие страницы одного вида — один документ. Отметьте «начинается здесь», если подряд идут два документа одного вида (например, два инвойса). Каждая часть станет отдельным документом поставки и будет привязана к тем же автомобилям, что и исходный файл. Исходный файл остаётся в поставке с отметкой «разделён».</p>
      <PendingSubmitButton className="primary" pendingText="Разделяем…">Разделить</PendingSubmitButton>
    </form>
  </section>);
}
