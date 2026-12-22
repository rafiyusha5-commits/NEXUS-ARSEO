"use client";

import { useState } from "react";
import { formatDate } from "@/lib/documents/labels";

export type ReviewField = { key: string; label: string; type: "text" | "number" | "date"; value: string; unsure: boolean };

function Field({ field, editable }: { field: ReviewField; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const name = `field_${field.key}`;
  if (editing) return <label className="review-field is-editing">{field.label}
    <input name={name} type={field.type} step={field.type === "number" ? "0.001" : undefined} min={field.type === "number" ? "0" : undefined} defaultValue={field.value} autoFocus/></label>;
  const shown = field.type === "date" && field.value ? formatDate(field.value) : field.value;
  return <div className={`review-field${field.unsure ? " is-unsure" : ""}`}>
    <span><small>{field.label}</small><b>{shown || "не найдено"}</b>{field.unsure && <em>Nexus не уверен, сверьте с документом</em>}</span>
    <input type="hidden" name={name} value={field.value}/>
    {editable && <button type="button" className="review-pen" aria-label={`Изменить: ${field.label}`} title="Изменить" onClick={() => setEditing(true)}>✎</button>}
  </div>;
}

/** What was read in a document, a line per value with its own ✎ (owner rule 21.12.2026: no rows of open inputs). */
export function ReviewFields({ fields, editable }: { fields: ReviewField[]; editable: boolean }) {
  const found = fields.filter(field => field.value), missing = fields.filter(field => !field.value);
  return <div className="review-fields">
    {found.map(field => <Field key={field.key} field={field} editable={editable}/>)}
    {missing.length > 0 && <details className="docs-collapse"><summary>Не найдено в документе: {missing.length}</summary>
      {missing.map(field => <Field key={field.key} field={field} editable={editable}/>)}</details>}
  </div>;
}
