"use client";

import { useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { CHOOSE, parseInvoiceGoodsForm } from "@/lib/shipments/invoice-goods-form";

// The form of «Товары из инвойса». Before sending it checks the pressed rows as the server will: an order for every
// line to be added in a shipment of several orders, and parts of a split line that add up to the invoice line. A
// refused line is named, its fields marked, and nothing is sent: the choices made in the other rows stay as they are
// (a sent form is reset by React after the action, so a server refusal would lose them).
export function InvoiceGoodsForm({ action, children }: { action: (form: FormData) => Promise<void>; children: ReactNode }) {
  const [message, setMessage] = useState("");
  const check = (event: FormEvent<HTMLFormElement>) => {
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const parsed = parseInvoiceGoodsForm(new FormData(form, submitter instanceof HTMLButtonElement ? submitter : null));
    form.querySelectorAll("[aria-invalid]").forEach(field => field.removeAttribute("aria-invalid"));
    if (!("error" in parsed)) { setMessage(""); return; }
    event.preventDefault();
    const named = parsed.field ? [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].filter(field => field.name === parsed.field) : [];
    // Of a line's order lists, the ones still without an order; all of them when each has one (the same twice).
    const empty = named.filter(field => field instanceof HTMLSelectElement && (!field.value || field.value === CHOOSE));
    const fields = empty.length ? empty : named;
    fields.forEach(field => field.setAttribute("aria-invalid", "true"));
    fields[0]?.focus();
    setMessage(parsed.error);
  };
  const changed = (event: ChangeEvent<HTMLFormElement>) => {
    const target = event.target as EventTarget;
    if ((target instanceof HTMLSelectElement || target instanceof HTMLInputElement) && target.value) target.removeAttribute("aria-invalid");
  };
  return <form action={action} onSubmit={check} onChange={changed}>
    {message && <p className="invoice-goods-missing" role="alert">{message}</p>}
    {children}
  </form>;
}
