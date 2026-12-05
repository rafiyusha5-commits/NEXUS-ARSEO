import { createClient } from "@/lib/supabase/server";
import { loadAgentConfig, webVoiceEnabled } from "@/lib/agent/config";
import { sessionPermissions } from "@/lib/agent/server/service";

const json = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// Whether the assistant on every page (src/components/assistant/assistant-dock.tsx) is shown to this employee, with
// today's requests: the same conditions as the assistant's page (src/app/assistant/page.tsx). Nothing else is returned.
export async function GET() {
  const config = loadAgentConfig();
  if (!config.enabled) return json({ available: false });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return json({ available: false }, 401);
  const { data: profile } = await supabase.from("profiles").select("is_active,user_type").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || profile.user_type !== "employee") return json({ available: false });
  if (!(await sessionPermissions(supabase)(["agent.use"])).has("agent.use")) return json({ available: false });
  const { data, error } = await supabase.rpc("my_agent_usage");
  const usage = (Array.isArray(data) ? data[0] : data) as { requests_used?: number; request_limit?: number; budget_configured?: boolean } | null;
  if (error || !usage?.budget_configured) return json({ available: false });
  return json({ available: true, used: Number(usage.requests_used ?? 0), limit: Number(usage.request_limit ?? 0),
    operationsEnabled: process.env.AGENT_OPERATIONS_ENABLED === "true", voice: webVoiceEnabled() });
}
