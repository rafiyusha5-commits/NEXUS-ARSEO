import { authorizedSchedule, loadNationalBankDays, SCHEDULE_DAYS, type LoadResult } from "@/lib/finance/national-bank-rates";
import { createAdminClient } from "@/lib/supabase/admin";

// Daily load of official rates (docs/national-bank-rates.md). Called on a schedule with CRON_SECRET, never by an
// employee: the button on «Расходы и себестоимость» works with the employee's own rights.
export const maxDuration = 60;
const reply = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  if (!authorizedSchedule(request.headers.get("authorization"), process.env.CRON_SECRET)) return new Response(null, { status: 403 });
  const admin = createAdminClient();
  if (!admin) return reply({ ok: false }, 503);
  const gaps = await admin.rpc("national_bank_rate_gaps", { p_days: SCHEDULE_DAYS });
  if (gaps.error) return reply({ ok: false }, 503);
  const { codes, days } = gaps.data as { codes: string[]; days: string[] };
  if (!codes.length || !days.length) return reply({ ok: true, added: 0, failed: [] });
  const { rates, failed } = await loadNationalBankDays(days, codes);
  let added = 0;
  if (rates.length) {
    const saved = await admin.rpc("run_national_bank_rates", { p_rates: rates });
    if (saved.error) return reply({ ok: false, failed }, 503);
    added = (saved.data as LoadResult).added;
  }
  // Nothing came at all: an error status, so that the failed run is visible in the list of scheduled runs.
  return reply({ ok: rates.length > 0, added, failed }, rates.length ? 200 : 502);
}
