import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/access";
import { createDocumentDownloadUrl } from "@/lib/documents/operations.ts";
import { isUuid } from "@/lib/documents/rules.ts";
import { createDocumentGateway } from "@/lib/documents/supabase-gateway.ts";

// The sheet of a document shown beside its data (22.12.2026). The same checks and record as the download next door;
// the signed link shows the file instead of saving it. A refusal is an empty answer: it is drawn inside the page.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user } = await requireUser();
  const version = request.nextUrl.searchParams.get("version");
  const result = await createDocumentDownloadUrl(createDocumentGateway(supabase, user.id), id, version && isUuid(version) ? version : null, true);
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  return result.ok ? NextResponse.redirect(result.value, { status: 303, headers }) : new NextResponse(null, { status: 404, headers });
}
