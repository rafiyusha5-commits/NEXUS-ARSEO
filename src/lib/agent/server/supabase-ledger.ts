import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AgentLedger, FinishInput, Reservation } from "../types.ts";
import { SPEECH_MODEL, type SpeechLedger } from "../voice-question.ts";
import type { ReaderLedger } from "../../ocr/providers/claude.ts";

const KNOWN = ["AGENT_FORBIDDEN", "AGENT_DAILY_LIMIT", "AGENT_MONTHLY_BUDGET", "AGENT_RUN_BUDGET_EXCEEDED"];

/**
 * Accounting with the server key (service_role). Employees cannot call these RPCs with their own
 * session, so a finish token never reaches them and they cannot report invented usage or refunds.
 * `serverClient` must be used for these two RPCs only: business data is read with the session client.
 * The user id comes from the session the route verified with auth.getUser(); the database checks
 * that this employee is active and holds agent.use, and enforces limits under row locks.
 */
export function createSupabaseLedger(serverClient: SupabaseClient): AgentLedger {
  return {
    async reserve({ userId, channel, questionExcerpt, reserveUsdMicros }) {
      const { data, error } = await serverClient.rpc("agent_reserve_run", {
        p_user_id: userId, p_channel: channel, p_question_excerpt: questionExcerpt, p_reserve_usd_micros: reserveUsdMicros,
      });
      if (error) throw new Error(KNOWN.find((code) => error.message?.includes(code)) ?? "AGENT_LEDGER_ERROR");
      const row = (Array.isArray(data) ? data[0] : data) as { run_id?: string; finish_token?: string; requests_used?: number; request_limit?: number } | null;
      if (!row?.run_id || !row.finish_token) throw new Error("AGENT_LEDGER_ERROR");
      return { userId, runId: row.run_id, finishToken: row.finish_token, requestsUsed: Number(row.requests_used ?? 0), requestLimit: Number(row.request_limit ?? 0) };
    },
    async finish(reservation: Reservation, input: FinishInput) {
      const { error } = await serverClient.rpc("agent_finish_run", {
        p_user_id: reservation.userId, p_run_id: reservation.runId, p_finish_token: reservation.finishToken, p_status: input.status, p_error_code: input.errorCode,
        p_refund: input.refund, p_provider: input.provider, p_model: input.model, p_steps: input.steps, p_tool_calls: input.toolCalls,
        p_input_tokens: input.inputTokens, p_output_tokens: input.outputTokens, p_actual_usd_micros: input.actualUsdMicros,
        p_tools: input.tools,
      });
      if (error) throw new Error("AGENT_LEDGER_ERROR");
    },
  };
}

/**
 * Accounting of a recognition of the web assistant's voice question (agent_reserve_speech, 202612050600), with the
 * server key like the ledger above. The run spends money only: it never takes or returns a question of the day.
 */
export function createSupabaseSpeechLedger(serverClient: SupabaseClient): SpeechLedger {
  return {
    async reserve({ userId, reserveUsdMicros }) {
      const { data, error } = await serverClient.rpc("agent_reserve_speech", { p_user_id: userId, p_reserve_usd_micros: reserveUsdMicros });
      if (error) {
        const known = [...KNOWN, "AGENT_SPEECH_LIMIT"].find((code) => error.message?.includes(code));
        // Until the owner applies 202612050600 the function does not exist (PostgREST PGRST202).
        throw new Error(known ?? (error.code === "PGRST202" || error.code === "42883" ? "VOICE_NOT_READY" : "AGENT_LEDGER_ERROR"));
      }
      const row = (Array.isArray(data) ? data[0] : data) as { run_id?: string; finish_token?: string } | null;
      if (!row?.run_id || !row.finish_token) throw new Error("AGENT_LEDGER_ERROR");
      return { userId, runId: row.run_id, finishToken: row.finish_token };
    },
    async finish(reservation, input) {
      const { error } = await serverClient.rpc("agent_finish_run", {
        p_user_id: reservation.userId, p_run_id: reservation.runId, p_finish_token: reservation.finishToken, p_status: input.status,
        p_error_code: input.errorCode, p_refund: false, p_provider: "openai", p_model: SPEECH_MODEL, p_steps: 0, p_tool_calls: 0,
        // Tokens of the recognition stay out of the token columns, as for Telegram voice: the money includes them.
        p_input_tokens: 0, p_output_tokens: 0, p_actual_usd_micros: input.actualUsdMicros,
        p_tools: [{ name: "speech_to_text", params: { duration_seconds: input.durationSeconds }, rows: 0, truncated: false, ms: input.ms }],
      });
      if (error) throw new Error("AGENT_LEDGER_ERROR");
    },
  };
}

/**
 * Accounting of Claude's reading of shipment documents (agent_reserve_document, 202612130300), with the server key like
 * the ledgers above, for the employee who started the reading. Each model call is a run of kind 'document': it spends
 * money from the readings' own monthly budget only (202612160200) and never takes or returns a question of the day.
 */
export function createSupabaseDocumentLedger(serverClient: SupabaseClient, userId: string): ReaderLedger {
  return {
    async reserve(reserveUsdMicros) {
      const { data, error } = await serverClient.rpc("agent_reserve_document", { p_user_id: userId, p_reserve_usd_micros: reserveUsdMicros });
      if (error) {
        const known = [...KNOWN, "AGENT_DOCUMENT_LIMIT"].find((code) => error.message?.includes(code));
        // Until the owner applies 202612130300 the function does not exist (PostgREST PGRST202).
        throw new Error(known ?? (error.code === "PGRST202" || error.code === "42883" ? "DOCUMENT_READER_NOT_READY" : "AGENT_LEDGER_ERROR"));
      }
      const row = (Array.isArray(data) ? data[0] : data) as { run_id?: string; finish_token?: string } | null;
      if (!row?.run_id || !row.finish_token) throw new Error("AGENT_LEDGER_ERROR");
      return { runId: row.run_id, finishToken: row.finish_token };
    },
    async finish(reservation, result) {
      const { error } = await serverClient.rpc("agent_finish_run", {
        p_user_id: userId, p_run_id: reservation.runId, p_finish_token: reservation.finishToken, p_status: result.status,
        p_error_code: result.errorCode, p_refund: false, p_provider: "anthropic", p_model: result.model, p_steps: 0, p_tool_calls: 0,
        p_input_tokens: result.inputTokens, p_output_tokens: result.outputTokens, p_actual_usd_micros: result.usdMicros, p_tools: [],
      });
      if (error) throw new Error("AGENT_LEDGER_ERROR");
    },
  };
}
