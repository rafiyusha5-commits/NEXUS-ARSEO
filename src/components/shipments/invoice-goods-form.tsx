"use client";

import { useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { missingOrders, missingOrdersMessage } from "@/lib/shipments/invoice-goods-form";

// The form of «Товары из инвойса». In a shipment of several orders it checks, before sending, that every line to be
// added has an order. A refused line is named and its order list marked, and nothing is sent: the orders chosen in the
// other rows stay as they are (a sent form is reset by React after the action, so a server refusal would lose them).
export function InvoiceGoodsForm({ action, children }: { action: (form: FormData) => Promise<void>; children: ReactNode }) {
  const [message, setMessage] = useState("");
  const check = (event: FormEvent<HTMLFormElement>) => {
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const missing = missingOrders(new FormData(form, submitter instanceof HTMLButtonElement ? submitter : null));
    form.querySelectorAll("select[aria-invalid]").forEach(select => select.removeAttribute("aria-invalid"));
    if (!missing.length) { setMessage(""); return; }
    event.preventDefault();
    const selects = missing.flatMap(({ key }) => [...form.querySelectorAll<HTMLSelectElement>("select")].filter(select => select.name === `order:${key}`));
    selects.forEach(select => select.setAttribute("aria-invalid", "true"));
    selects[0]?.focus();
    setMessage(missingOrdersMessage(missing.map(row => row.line)));
  };
  const changed = (event: ChangeEvent<HTMLFormElement>) => {
    if (event.target instanceof HTMLSelectElement && event.target.value) event.target.removeAttribute("aria-invalid");
  };
  return <form action={action} onSubmit={check} onChange={changed}>
    {message && <p className="invoice-goods-missing" role="alert">{message}</p>}
    {children}
  </form>;
}
