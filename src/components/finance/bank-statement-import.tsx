"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { importBankOutgoing, readBankStatementPdf, type PdfStatementSummary } from "@/app/finance/bank/actions";
import { ImportReview } from "@/components/finance/import-review";
import { decodeStatement, parseBankStatement, type ParsedStatement } from "@/lib/finance/bank-statement";
import { money } from "@/lib/finance/receivables";

async function sha256(buffer: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
const day = (value: string | null) => value ? value.split("-").reverse().join(".") : "—";
// «1 операция», «3 операции», «5 операций».
const operations = (count: number) => `${count} ${count % 10 === 1 && count % 100 !== 11 ? "операция" : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? "операции" : "операций"}`;
const isPdf = (file: File) => /\.pdf$/i.test(file.name) || file.type === "application/pdf";

// The statement: a file for 1С is read in the browser; a PDF (Alatau City Bank) is read on the server and checked
// against the bank's totals (202612071000). Only incoming payments go on to the preview; the file itself is not stored.
// Payments out are loaded separately by those who pay (202612071100): Nexus proposes an expense for each, a person confirms.
export function BankStatementImport({ currencies, canImportIncoming = true, canPay = false }: { currencies: string[]; canImportIncoming?: boolean; canPay?: boolean }) {
  const router = useRouter();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [outgoingResult, setOutgoingResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [loadingOutgoing, setLoadingOutgoing] = useState(false);
  const [parsed, setParsed] = useState<ParsedStatement | null>(null);
  const [summary, setSummary] = useState<PdfStatementSummary | null>(null);
  const [file, setFile] = useState<{ name: string; sha: string } | null>(null);
  const [currency, setCurrency] = useState("");
  const [problem, setProblem] = useState("");
  const [reading, setReading] = useState(false);
  const loadSequence = useRef(0);
  async function load(selected?: File) {
    const sequence = ++loadSequence.current;
    setParsed(null); setSummary(null); setFile(null); setProblem(""); setCurrency(""); setOutgoingResult(null);
    setSelectedFile(selected ?? null);
    if (!selected) return;
    try {
      let result: ParsedStatement, read: { name: string; sha: string }, details: PdfStatementSummary | null = null;
      if (isPdf(selected)) {
        setReading(true);
        const form = new FormData();
        form.set("file", selected);
        const answer = await readBankStatementPdf(form);
        if (sequence !== loadSequence.current) return;
        if (!answer.ok) { setProblem(answer.message); return; }
        result = answer.statement; read = answer.file; details = answer.summary;
      } else {
        const buffer = await selected.arrayBuffer();
        result = parseBankStatement(decodeStatement(new Uint8Array(buffer)));
        read = { name: selected.name, sha: await sha256(buffer) };
      }
      if (sequence !== loadSequence.current) return;
      setFile(read);
      setParsed(result);
      setSummary(details);
      if (result.currency && currencies.includes(result.currency)) setCurrency(result.currency);
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      setProblem(error instanceof Error ? error.message : "Не удалось прочитать файл.");
    } finally {
      if (sequence === loadSequence.current) setReading(false);
    }
  }
  async function loadOutgoing() {
    if (!selectedFile || loadingOutgoing) return;
    setLoadingOutgoing(true);
    try {
      const form = new FormData();
      form.set("file", selectedFile);
      const answer = await importBankOutgoing(form);
      setOutgoingResult(answer);
      if (answer.ok) router.refresh();
    } catch {
      setOutgoingResult({ ok: false, message: "Ответ не получен. Повторите: уже загруженные списания не задвоятся." });
    } finally {
      setLoadingOutgoing(false);
    }
  }
  const total = (parsed?.incoming ?? []).reduce((sum, payment) => sum + payment.amount, 0);
  const own = (bin: string | null) => Boolean(summary?.ownerBin && bin === summary.ownerBin);
  return <div className="bank-import">
    <label className="wide-field">Выписка: PDF Alatau City Bank или файл для 1С (kl_to_1c.txt)<input type="file" accept=".pdf,.txt,application/pdf,text/plain" onChange={event => load(event.target.files?.[0])}/></label>
    <p className="form-help">PDF — выписка счёта, скачанная из интернет-банка; Nexus сверяет прочитанные операции с итогами банка (обороты, «ИТОГО», остатки) и при расхождении не загружает выписку. Файл не хранится; в Nexus попадают поступления: дата, сумма, плательщик, БИН и назначение. Повторно загруженные платежи пропускаются.</p>
    {reading && <p role="status" className="form-help">Читаем выписку…</p>}
    {problem && <div className="login-error admin-message">{problem}</div>}
    {parsed && file && <>
      <div className="operation-facts">
        {summary && <div><small>Банк</small><strong>{summary.bank}</strong></div>}
        <div><small>Счёт</small><strong>{parsed.accounts.join(", ") || "не указан"}{parsed.currency ? ` · ${parsed.currency}` : ""}</strong></div>
        <div><small>Период</small><strong>{day(parsed.periodFrom)} — {day(parsed.periodTo)}</strong></div>
        <div><small>Поступлений</small><strong>{parsed.incoming.length} на {money(total, currency)}</strong></div>
        <div><small>Списаний</small><strong>{parsed.outgoing}{summary ? ` на ${money(summary.turnoverDebit, currency)}` : " (пропущены)"}</strong></div>
        {summary && <div><small>Остаток</small><strong>{money(summary.opening)} → {money(summary.closing, currency)}</strong></div>}
      </div>
      {summary && !parsed.problems.length && <p className="form-help">Сверено с итогами банка: прочитаны все операции ({operations(parsed.documents)}), обороты и остатки сходятся.{summary.ownerName ? ` Владелец счёта: ${summary.ownerName}${summary.ownerBin ? `, БИН ${summary.ownerBin}` : ""}.` : ""}</p>}
      {parsed.problems.length > 0 && <div className="setup-notice">{summary ? "Выписка не загружается — прочитано не так, как у банка: " : "Не прочитаны: "}{parsed.problems.slice(0, 5).join("; ")}{parsed.problems.length > 5 ? "…" : ""}</div>}
      <div className="table-wrap"><table className="data-table"><thead><tr><th>Дата</th><th>№</th><th>Плательщик</th><th>Сумма</th><th>Назначение</th></tr></thead><tbody>
        {parsed.incoming.map((payment, index) => <tr key={index}><td>{day(payment.doc_date)}</td><td>{payment.doc_number ?? "—"}</td><td>{payment.payer_name ?? "—"}<br/><small>{payment.payer_bin ? `БИН ${payment.payer_bin}` : ""}{own(payment.payer_bin) ? " · свои счета, не покупатель" : ""}</small></td><td>{money(payment.amount)}</td><td>{payment.purpose ?? "—"}</td></tr>)}
      </tbody></table></div>
      {summary && summary.outgoing.length > 0 && <>
        <p className="form-help">Списания загружаются отдельно. Nexus найдёт получателя по БИН и предложит расход по номеру счёта или акта и сумме; оплата вносится только после того, как вы её подтвердите в списке «Списания» ниже. Списания на свои счета отмечаются сразу.</p>
        <div className="table-wrap"><table className="data-table"><thead><tr><th>Дата</th><th>№</th><th>Получатель</th><th>Сумма</th><th>Назначение</th></tr></thead><tbody>
          {summary.outgoing.map(operation => <tr key={operation.row}><td>{day(operation.postingDate)}</td><td>{operation.docNumber}</td><td>{operation.counterpartyName ?? "—"}<br/><small>{operation.counterpartyBin ? `БИН/ИИН ${operation.counterpartyBin}` : ""}</small></td><td>{money(operation.amount)}</td><td>{operation.purpose ?? "—"}</td></tr>)}
        </tbody></table></div>
        {canPay && !parsed.problems.length && <button type="button" className="secondary" disabled={loadingOutgoing || outgoingResult?.ok} onClick={loadOutgoing}>
          {loadingOutgoing ? "Загружаем списания…" : `Загрузить списания (${summary.outgoing.length}) для разнесения`}</button>}
        {!canPay && <p className="form-help">Загрузить списания может сотрудник с правом оплаты.</p>}
        {outgoingResult && <p role="status" className={outgoingResult.ok ? "login-success admin-message" : "login-error admin-message"}>{outgoingResult.message}</p>}
      </>}
      {canImportIncoming && <>
      <div className="inline-form"><label>Валюта счёта<select name="currency" value={currency} onChange={event => setCurrency(event.target.value)}><option value="">Укажите валюту по выписке</option>{currencies.map(code => <option key={code} value={code}>{code}</option>)}</select></label></div>
      {currency && parsed.accounts.length === 1 && parsed.incoming.length > 0 && <ImportReview key={`${file.sha}:${currency}`} payload={{ kind:"bank",file_name:file.name,file_sha256:file.sha,currency,account:parsed.accounts[0],period_from:parsed.periodFrom,period_to:parsed.periodTo,owner_bin:summary?.ownerBin ?? null,rows:parsed.incoming.map(row => ({...row})),problems:parsed.problems }}/ >}
      {parsed.accounts.length === 1 && parsed.incoming.length === 0 && <p className="form-help">Поступлений в выписке нет — загружать в дебиторку нечего.</p>}
      {parsed.accounts.length !== 1 && <p role="alert">Нужна выписка одного счёта и одной валюты. Многосчётный файл не загружается.</p>}
      </>}
    </>}
  </div>;
}
