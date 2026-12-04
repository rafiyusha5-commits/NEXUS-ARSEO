import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// supabase/tools/source-extraction-failures.sql is run by people against the production database. It must not be
// able to change anything and must not print document content, file names or free-text error messages.
const sql = readFileSync(new URL("../../supabase/tools/source-extraction-failures.sql", import.meta.url), "utf8");
const statements = sql.split("\n").filter(line => !line.trimStart().startsWith("--") && !line.trimStart().startsWith("\\")).join("\n");

describe("source extraction failures diagnostic", () => {
  it("runs inside a read-only transaction that is rolled back", () => {
    assert.match(statements, /^\s*begin transaction read only;/);
    assert.match(statements, /rollback;\s*$/);
  });

  it("only reads", () => {
    assert.doesNotMatch(statements, /\b(insert|update|delete|merge|alter|drop|create|grant|revoke|truncate|copy|call|perform)\b/i);
    assert.doesNotMatch(statements, /\bset\s+(session|role|local)\b/i);
  });

  it("never prints document content, file names or raw error messages", () => {
    for (const column of ["extracted_data", "field_evidence", "confirmed_data", "conflicts", "original_filename", "storage_path", "comment", "requested_by", "reviewed_by", "uploaded_by"]) {
      assert.doesNotMatch(statements, new RegExp(`\\b${column}\\b`), column);
    }
    // error_message is only compared with fixed texts, never selected as a value.
    const selected = [...statements.matchAll(/select([\s\S]*?)\bfrom\b/gi)].map(match => match[1]).join("\n");
    assert.doesNotMatch(selected.replace(/when\s+e\.error_message[^\n]*/g, ""), /error_message/);
  });
});
