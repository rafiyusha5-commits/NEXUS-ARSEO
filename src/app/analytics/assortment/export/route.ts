import { requireUser } from "@/lib/auth/access";
import { abcRows, COVER_WEEKS, idleRows, parseAssortmentParams, type AbcReport, type IdleReport } from "@/lib/analytics/assortment";
import { createXlsx } from "@/lib/xlsx";

// The assortment report as on the screen, as XLSX: ABC for the period or the stock that does not sell. The database
// refuses without the rights and leaves out the amounts the employee may not see, so the file has nothing more.
export async function GET(request: Request) {
  const { supabase } = await requireUser();
  const url = new URL(request.url);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date());
  const param = (name: string) => url.searchParams.get(name) ?? undefined;
  const { view, basis, from, to, weeks } = parseAssortmentParams(
    { view: param("view"), basis: param("basis"), from: param("from"), to: param("to"), weeks: param("weeks") }, today);
  const headers = (name: string) => ({
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" });
  if (view === "abc") {
    const { data, error } = await supabase.rpc("assortment_abc", { p_from: from, p_to: to, p_basis: basis });
    if (error || !data) return new Response("Нет доступа к ABC-анализу", { status: 403 });
    const buffer = createXlsx([{ name: "ABC", rows: abcRows(data as AbcReport) }]);
    return new Response(new Uint8Array(buffer), { headers: headers(`Nexus-ABC-${basis}-${from}-${to}.xlsx`) });
  }
  const { data, error } = await supabase.rpc("idle_stock", { p_weeks: weeks, p_cover_weeks: COVER_WEEKS });
  if (error || !data) return new Response("Нет доступа к отчёту о товаре без продаж", { status: 403 });
  const buffer = createXlsx([{ name: "Не продаётся", rows: idleRows(data as IdleReport) }]);
  return new Response(new Uint8Array(buffer), { headers: headers(`Nexus-idle-stock-${weeks}w-${today}.xlsx`) });
}
