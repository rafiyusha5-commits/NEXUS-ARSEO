#!/usr/bin/env bash
# Applies all Supabase migrations to a throwaway local PostgreSQL cluster (with a
# minimal Supabase stub) and runs the SQL test files from supabase/tests.
# Requires PostgreSQL 15+ server binaries (initdb, pg_ctl) and psql.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PGBIN="${PGBIN:-$(pg_config --bindir 2>/dev/null || true)}"
if [[ -z "$PGBIN" || ! -x "$PGBIN/initdb" ]]; then
  PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
fi
if [[ -z "$PGBIN" || ! -x "$PGBIN/initdb" ]]; then
  echo "PostgreSQL server binaries not found. Set PGBIN to the directory with initdb." >&2
  exit 2
fi

WORKDIR="$(mktemp -d)"
PORT="${PGPORT_TEST:-55439}"
RUN=()
if [[ "$(id -u)" == "0" ]]; then
  chown postgres "$WORKDIR"
  RUN=(runuser -u postgres --)
fi

cleanup() {
  "${RUN[@]}" "$PGBIN/pg_ctl" -D "$WORKDIR/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

# UTF8 like Supabase: with a POSIX locale initdb would pick SQL_ASCII and length() would count bytes.
"${RUN[@]}" "$PGBIN/initdb" -D "$WORKDIR/data" -A trust -U postgres --encoding=UTF8 --locale=C.UTF-8 >/dev/null
# NEXUS_TEST_CLOCK=19:20 starts the server with its clock at that time (UTC) of today: at 19:20 it is past midnight in
# Almaty, and a test or a function that mixes the two days fails at once, not on the evening someone happens to run it.
CLOCK=()
if [[ -n "${NEXUS_TEST_CLOCK:-}" ]]; then
  FAKETIME_LIB="$(ls /usr/lib/*/faketime/libfaketime.so.1 2>/dev/null | head -1 || true)"
  if [[ -z "$FAKETIME_LIB" ]]; then
    echo "NEXUS_TEST_CLOCK needs the package faketime" >&2
    exit 2
  fi
  CLOCK=(env "LD_PRELOAD=$FAKETIME_LIB" "FAKETIME=@$(date -u +%F) $NEXUS_TEST_CLOCK:00" FAKETIME_DONT_FAKE_MONOTONIC=1 TZ=UTC)
  echo "clock of the test server: $(date -u +%F) $NEXUS_TEST_CLOCK UTC"
fi
"${RUN[@]}" "${CLOCK[@]}" "$PGBIN/pg_ctl" -D "$WORKDIR/data" -l "$WORKDIR/server.log" \
  -o "-k $WORKDIR -p $PORT -c listen_addresses=''" -w start >/dev/null

# The business day of the application is Kazakhstan's (202609278300): tests live in it too, so that their own
# current_date is the "today" the functions use at any hour. business_date.test.sql sets other session zones itself.
export PGOPTIONS="-c client_min_messages=warning -c timezone=Asia/Almaty"
PSQL=(psql -h "$WORKDIR" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X)

"${PSQL[@]}" -f "$ROOT/supabase/tests/supabase_stub.sql"
for migration in "$ROOT"/supabase/migrations/*.sql; do
  # supabase/tests/before/<migration>.sql runs on the schema just before that migration and
  # proves that the problems it fixes were real (it must roll back its own changes).
  before="$ROOT/supabase/tests/before/$(basename "$migration")"
  if [[ -f "$before" ]]; then
    echo "before: $(basename "$migration")"
    "${PSQL[@]}" -v repo_root="$ROOT" -o /dev/null -f "$before"
  fi
  echo "migration: $(basename "$migration")"
  "${PSQL[@]}" -f "$migration"
done

echo "re-applying document migrations (idempotency check)"
# Order matters: 202609271600 redefines my_document_permissions() (adds "approve") and
# apply_document_version() from 202609271001. The final 202609271800 migration restores
# both the scoped Storage policies and the current supplier/buyer template model. The
# superseded 202609271700 schema cannot be re-applied after its columns were renamed.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609271001_document_management.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609271600_document_approvals.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609271800_counterparty_template_directions.sql" >/dev/null
# The reference import only replaces functions and re-creates its index and trigger.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609271900_reference_data_import.sql" >/dev/null
# Shipment execution consists of replaceable RPCs and recreated protection/audit triggers.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272100_shipment_execution.sql" >/dev/null
# Tasks and notifications: columns, policies, triggers and functions are re-created.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272200_shipment_tasks_notifications.sql" >/dev/null
# The security hardening replaces policies and functions of 1600 and 2200 re-applied above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272300_database_security_hardening.sql" >/dev/null
# Receiving is applied after hardening so its explicitly granted RPC remains available.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272400_shipment_transport_receiving.sql" >/dev/null
# Date corrections replace the protection trigger of 2100 re-applied above and are granted after 2300.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277300_shipment_date_corrections.sql" >/dev/null
# Customer orders and FEFO reservations are safe to re-apply before their tests.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272500_customer_orders_fefo.sql" >/dev/null
# Sticker layouts, print orders and marking orders are idempotent and re-applied before tests.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272600_stickers_marking.sql" >/dev/null
# Finance and costing are idempotent and re-applied before tests.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272700_finance_costing.sql" >/dev/null
# Integration registry and replaceable RPCs are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272800_integration_registry.sql" >/dev/null
# Operational analytics adds an idempotent permission grant.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609272900_operational_analytics.sql" >/dev/null
# Sales forecasts recreate versioned tables, policies and controlled workflow RPCs.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273000_sales_forecasts.sql" >/dev/null
# Purchase plans and their controlled shipment creation are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273100_purchase_plans.sql" >/dev/null
# Promotions, special orders and low-shelf-life programs are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273200_commercial_programs.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273300_external_client_portal.sql" >/dev/null
# Unified calendar and its replaceable RPCs are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273400_shipment_calendar.sql" >/dev/null
# Document generation provenance and its registration RPC are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273500_document_generation.sql" >/dev/null
# Source extraction, review and XLSX output support are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273600_source_document_extraction.sql" >/dev/null
# Export package registration adds output-format provenance and a replaceable guarded RPC.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273700_export_document_package.sql" >/dev/null
# Warehouse operation documents and their posting/reversal RPCs are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273800_inventory_operation_documents.sql" >/dev/null
# Restocking depleted batches: trigger, write-off and the repair are idempotent; grants follow the hardening.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277800_depleted_batch_restock.sql" >/dev/null
# Write-off and transfer only through a warehouse document: closes the direct RPCs granted by 2300 and 7800 above
# and replaces the line RPC of 3800.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278400_inventory_direct_operations.sql" >/dev/null
# Supplier assortment and its integrity triggers are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609273900_product_supplier_catalog.sql" >/dev/null
# Import customs-stage recovery is a repeatable data correction.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274000_import_customs_stages.sql" >/dev/null
# Purchase price visibility is permission-based and safe to re-apply.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274100_purchase_price_access.sql" >/dev/null
# Quantities from source documents: the hardening re-applied above resets function grants; idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277200_document_quantities.sql" >/dev/null
# The final portal hardening restores combined employee/client policies and pinned files.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274200_external_document_security.sql" >/dev/null
# Master-calculator storage and its guarded import/RPCs are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274300_calculator_master_data.sql" >/dev/null
# Expense cancellation replaces the costing functions of 2700 and 4100 re-applied above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278000_expense_cancel_costing.sql" >/dev/null
# The purchase price at the rate of the day the goods came replaces the calculation of 8000 above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278700_purchase_rate_date.sql" >/dev/null
# Froosh/Fazer catalogue cleanup is a repeatable, non-destructive data correction.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274400_froosh_fazer_supplier_cleanup.sql" >/dev/null
# Calculator barcode reconciliation only replaces guarded functions.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274500_calculator_identifier_reconciliation.sql" >/dev/null
# Reviewed extraction values are validated and applied only through a guarded RPC.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274600_source_document_review.sql" >/dev/null
# Export documents are registered as XLSX only; the guarded package RPC is replaceable (must stay after 3700).
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274700_export_documents_xlsx.sql" >/dev/null
# Party requisites for the export documents only extend the review allow-list.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274800_source_document_requisites.sql" >/dev/null
# OCR for scanned source documents: permission, columns and replaceable job RPCs are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609274900_source_document_ocr.sql" >/dev/null
# Reviewers may explicitly withdraw a wrong OCR confirmation and start a clean proposal.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275000_reopen_confirmed_ocr.sql" >/dev/null
# Several vehicles per shipment: columns, replaceable RPCs and the review function are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275100_multi_vehicle_shipments.sql" >/dev/null
# Received shipment items: replaces the item RPCs of 2100 and 4100 re-applied above; grants follow the hardening.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277700_received_shipment_items.sql" >/dev/null
# Assistant permissions, limits and traces: settings and grants are kept; functions are replaceable.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275200_agent_web_mvp.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275300_agent_telegram.sql" >/dev/null
# Telegram reliability: replaces the status function of 5300 and the accounting allow-lists; idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275400_telegram_reliability.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275500_agent_catalog.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275600_agent_archivist.sql" >/dev/null
# Receivables: tables, the sales trigger and RPCs are idempotent; grants are reset by the hardening re-applied above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277600_receivables.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275700_calculator_purchase_prices.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275800_agent_drive_archive.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609275900_drive_catalog.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276000_drive_catalog_safeupdate.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276100_drive_catalog_ocr.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276200_drive_archive_access.sql" >/dev/null
# Customer returns: grants are reset by the hardening re-applied above; tables and functions are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277500_customer_returns.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276300_telegram_delivery_authorization.sql" >/dev/null
# Logist proposals: grants are reset by the hardening re-applied above; tables and functions are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277400_logist_assistant.sql" >/dev/null
# Document check agent: its state table, rules and RPCs are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276400_document_check_agent.sql" >/dev/null
# Shelf life control agent: replaceable read-only rules and the daily summary RPC are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276500_shelf_life_control_agent.sql" >/dev/null
# Shipment number allocation replaces the existing guarded RPC and retains its grants.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276800_shipment_number_generation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276600_customer_order_fulfillment.sql" >/dev/null
# The list of shipping blockers is granted again after the hardening (2300) re-applied above revoked it.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278900_order_shipping_blockers.sql" >/dev/null
# Order notifications and rescheduling replace the list function of 8900 and add the notification type after 2200.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279000_order_blocker_notifications.sql" >/dev/null
# Shipment closing: permission, trigger, reopen RPC and the one-time repair are repeatable.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609276650_shipment_closing.sql" >/dev/null
# The operational summary is granted again after the hardening (2300) re-applied above revoked it.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278600_operational_summary.sql" >/dev/null
# Unit conversion replaces the reservation RPCs of 2500 and the fulfillment of 6600 re-applied above; it must follow them.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277100_uom_conversion.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609277900_reviewed_batch_integrity.sql" >/dev/null
# The Kazakhstan business day is a setting of every function that reads current_date: re-applying older migrations
# above re-creates those functions without it, so this one must follow them (8100 below reads no current_date).
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278300_kazakhstan_business_date.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278100_order_recovery_business_date.sql" >/dev/null
# The transport status rule replaces the function of 2100, 2300 and 8100 re-applied above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609278200_transport_status_after_receipt.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279100_reviewed_customs_costing.sql"

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279200_source_evidence_integrity.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279300_confirmed_invoice_evidence_refresh.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279400_customs_evidence_review.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279600_receivables_import_safety.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279500_reservation_replacement.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279700_customs_review_validation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279800_opening_import_revisions.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202609279900_customs_evidence_revision.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610190100_shipment_drive_folders.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610200100_drive_folder_reconciliation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610200200_document_transport_context.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610200300_document_processing_reliability.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610200400_integrated_document_operations.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610200500_purchase_cost_quantity.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610210200_historical_preparation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610210300_quantity_provenance.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610230100_assistant_operations.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610230200_assistant_order_fulfillment.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610230300_assistant_order_creation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610230400_assistant_reservation_review.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610230500_assistant_order_confirmation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240100_assistant_receiving.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240200_assistant_returns.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240300_assistant_return_decisions.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240400_assistant_return_cancellation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240500_assistant_expenses.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240600_assistant_expense_confirmation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240700_assistant_expense_allocation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240800_assistant_cost_calculation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610240900_assistant_cost_approval.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610241000_assistant_expense_cancellation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610241100_assistant_expense_reversal.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610241200_assistant_expense_payment.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610250100_assistant_confirmation_deadline.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610250200_assistant_document_access.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610270100_operational_archive.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202610280100_transport_gross_customs_review.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611010100_multi_batch_receiving.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611010200_admin_historical_sales.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611020100_historical_actual_receipt.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611030100_customs_line_matches.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611050100_exact_expense_allocation.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611080100_calculator_schema_review.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611080200_calculator_protected_product_fields.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611080300_kz_replenishment.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611100100_admin_order_date_correction.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611100300_carrier_directory.sql" >/dev/null
# 202611100300 recreates the history trigger with the plain guard; the retention migration replaces it
# with the guard that allows only the IIN removal, and the administrator grant must survive the re-apply.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611150100_freight_administrator_permissions.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611150200_driver_documents_retention.sql" >/dev/null

"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611100200_system_monitoring.sql" >/dev/null
# The batch cost rule replaces approve_shipment_cost (202609279100) and the assistant cost approval preview and
# confirmation (202610240900, 202610241000) re-applied above, so it is re-applied after all of them.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611160100_batch_cost_by_receipt.sql" >/dev/null
# The price list grants its RPCs explicitly; the hardening re-applied above resets function grants. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611170100_sales_price_list.sql" >/dev/null
# Order prices from the price list replace add_customer_order_item (202609272500), create_sale_from_commercial_program
# (202609273200) and the assistant draft preview/handler (202610230300) re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611170200_order_price_substitution.sql" >/dev/null
# Batch margins re-define the notification types of 202609279000 re-applied above and grant their RPCs. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611170300_batch_price_margins.sql" >/dev/null
# Payables replace mark_expense_paid, cancel_expense, reverse_expense and the assistant payment preview re-applied above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611170400_payables.sql" >/dev/null
# Profitability grants its RPCs explicitly; the hardening re-applied above resets function grants. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611170500_profitability.sql" >/dev/null
# Telegram delivery grants its RPCs explicitly; the hardening re-applied above resets function grants. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611170600_telegram_notifications.sql" >/dev/null
# Advances redefine the payables register and the payment check of 202611170400 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611170700_supplier_advances.sql" >/dev/null
# Order line prices redefine the customer price of 202611170100 re-applied above and grant their RPCs. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611180100_order_line_prices.sql" >/dev/null
# Calculator price blocks patch the calculator import and structure review of 202611080100/0200 and the validation of
# 202609274300 re-applied above, and grant their RPC. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611190200_calculator_price_blocks.sql" >/dev/null
# The advance type check redefines apply_advance of 202611170700 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611210100_advance_type_check.sql" >/dev/null
# Overpayments of reversed expenses redefine the payment check, apply_advance and the register of 202611170700/0100
# re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611210200_reversed_expense_overpayment.sql" >/dev/null
# Shipment shares of profitability redefine the report and lines of 202611170500 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611210300_profitability_shipment_shares.sql" >/dev/null
# Assistant reports redefine the trace check agent_clean_tools of 202610240400 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611210700_assistant_reports.sql" >/dev/null
# Stage status keeps completion dates: redefines change_shipment_stage_status of 202609272300 re-applied above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611220100_stage_status_keeps_dates.sql" >/dev/null
# Order prefixes grant their RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611220200_order_prefixes.sql" >/dev/null
# New Drive files re-define the notification types of 202611170300 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611220300_drive_new_files.sql" >/dev/null
# The order workbook grants its RPC after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611220400_order_workbook.sql" >/dev/null
# Distribution orders grant their RPC after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611220500_distribution_orders.sql" >/dev/null
# The payment calendar re-defines the notification types and Telegram rules of 202611220300/202611170600 re-applied
# above and grants its RPCs after the hardening. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280200_cash_calendar.sql" >/dev/null
# The workbook choice grants its RPC after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611230100_shipment_workbook_choice.sql" >/dev/null
# The order workbook with the euro currency rule (202611250400) replaces 202611220400 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611250400_order_workbook_currency.sql" >/dev/null
# Receivables build each ledger once (202611250300): replaces the functions of 202609277600 re-applied above.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611250300_receivables_ledger_once.sql" >/dev/null
# Losses (202611280100): the hardening re-applied above resets the grants of its RPCs; the reasons, the posting check and
# the reports are idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280100_loss_report.sql" >/dev/null
# The assortment analysis (202612071300) grants its RPCs after the hardening and reads the stock like the loss report
# re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612071300_assortment_abc.sql" >/dev/null
# Inventory counts grant their RPCs after the hardening and use the loss reasons of 202611280100. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280300_inventory_counts.sql" >/dev/null
# Scanning grants its RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280500_scan_codes.sql" >/dev/null
# Mobile operations (202611280600) replace the document RPCs of 3800 and 8400 re-applied above and grant their own after
# the hardening. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280600_mobile_operations.sql" >/dev/null
# Batches expected by the packing list (202611280700) replace the scanning RPCs of 0500 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280700_expected_batches.sql" >/dev/null
# Regrade by expiry (202611280800) grants its RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280800_expiry_regrade.sql" >/dev/null
# The executive dashboard grants its RPCs after the hardening; it reads the reports of 202611280100/0200. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611280400_executive_dashboard.sql" >/dev/null
# Customers who stopped ordering (202612071400) replace the dashboard functions of 202611280400 re-applied above and grant
# their RPC after the hardening. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612071400_customer_order_rhythm.sql" >/dev/null
# Shipment numbers by type (202611300100) replace create_shipment_with_stages of 6800 and 270100 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202611300100_shipment_number_by_type.sql" >/dev/null
# The reconciliation decisions (202612040500) grant their RPC after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612040500_shipment_reconciliation.sql" >/dev/null
# «У каждого своё» (202612040600) replaces the RPC of 202612040500 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612040600_reconciliation_keep_each.sql" >/dev/null
# The voice question (202612050600) replaces agent_finish_run of 202609275400 re-applied above and grants its reserve
# after the hardening. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612050600_agent_web_speech.sql" >/dev/null
# Trade spend (202612051000) grants its RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612051000_trade_spend.sql" >/dev/null
# Promotion results (202612051100) grant their RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612051100_promo_results.sql" >/dev/null
# Reading the chain's report file (202612061000) grants its RPC after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612061000_promo_claim_import.sql" >/dev/null
# Chains' acts read into payments (202612061100) grant their RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612061100_trade_acts.sql" >/dev/null
# Conducting a past draft as a historical sale (202612070100) grants its RPC after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612070100_draft_to_historical_sale.sql" >/dev/null
# Bank statements as PDF (202612071000) patch the import plan and confirmation of 9600/9800 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612071000_bank_statement_pdf.sql" >/dev/null
# Payments out of bank statements (202612071100) grant their RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612071100_bank_outgoing.sql" >/dev/null
# The trace parameters of the assistant (202612071200) replace agent_clean_tools of 202611210700 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612071200_assistant_trade_reports.sql" >/dev/null
# Files of a customer order (202612090100) replace validate_document_link_target of 202609271001 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612090100_sale_documents.sql" >/dev/null
# Split scans (202612090200) grant their RPC after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612090200_document_splits.sql" >/dev/null
# Order codes on shipment lines (202612090300) replace create_shipment_item of 202609274100, allocate_shipment_item of
# 202609277700, apply_order_workbook of 202611250400 and choose_shipment_workbook of 202611230100 re-applied above and
# drop their old signatures. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612090300_shipment_item_orders.sql" >/dev/null
# Goods payments out of bank statements (202612100100) replace the policy and functions of 202612071100 re-applied above
# and grant their helper after the hardening. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612100100_bank_outgoing_goods_visibility.sql" >/dev/null
# «Хватит ли товара» (202612110100) grants its RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612110100_stock_cover.sql" >/dev/null
# «Заказ поставщику» (202612110200) grants its RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612110200_supplier_order.sql" >/dev/null
# «В план закупок» (202612110300) replaces create_purchase_plan_version, approve_purchase_plan (202609273100) and
# upsert_purchase_plan_line (202609273900) re-applied above and grants its RPC after the hardening. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612110300_supplier_order_plan.sql" >/dev/null
# The card of a document from its recognition (202612130100) grants its RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612130100_document_autofill.sql" >/dev/null
# Larger documents from Drive (202612130200): 202609271001 re-applied above resets the bucket limit to 4 MB. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612130200_drive_document_size.sql" >/dev/null
# Claude reading shipment documents (202612130300) replaces agent_finish_run of 202609275400 and 202612050600 re-applied
# above and grants its reserve after the hardening. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612130300_document_reader_ledger.sql" >/dev/null
# Separate budgets of the assistant and of the readings (202612160200) replace agent_reserve_run of 202609275200,
# agent_reserve_speech of 202612050600 and agent_reserve_document and agent_finish_run of 202612130300 re-applied above.
# Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612160200_document_reader_budget.sql" >/dev/null
# Goods from the invoice (202612160500) grant their RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612160500_invoice_goods.sql" >/dev/null
# Its line-by-line version (202612160600) replaces apply_invoice_goods again: re-applied after it. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612160600_invoice_goods_orders.sql" >/dev/null
# Lines split between orders (202612160700) replace apply_invoice_goods once more: re-applied after it. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612160700_invoice_goods_parts.sql" >/dev/null
# Expenses from the documents of a shipment (202612210100) grant their RPCs after the hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612210100_expenses_from_documents.sql" >/dev/null
# The right to ship an order (202612220100) patches fulfill_customer_order and the assistant's check re-created above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612220100_sales_fulfill_right.sql" >/dev/null
# Official rates (202612220200) grant their RPCs and replace the digest of 202610200500 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612220200_national_bank_rates.sql" >/dev/null
# Partial shipment (202612230100) grants its RPCs and patches the planning functions and the rhythm re-created above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612230100_partial_shipment.sql" >/dev/null
# One receipt per shipment line (202612280100) replaces receive_inventory_batch of 202609272300 and
# shipment_item_is_received of 202609277700 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612280100_batch_registered_once.sql" >/dev/null
# Weights of the cargo documents only (202612300100) replaces document_check_findings of 202609279200 and
# refresh_document_check of 202609276400 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612300100_document_check_cargo_weights.sql" >/dev/null
# Deleting and returning a document (202612310200) replaces archive_document of 202609271001 and grants its RPCs after the
# hardening re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202612310200_document_delete_restore.sql" >/dev/null
# «Кому платим» of a truck (202701010100) replaces update_shipment_transport of 202610280100, the confirmation of a reading of
# 202609279200 and the reconciliation RPC of 202612040600 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202701010100_truck_freight_payee.sql" >/dev/null
# Spreading an expense paid in advance (202701010200) replaces save_exact_expense_allocation of 202611050100 and the allocation
# check of the assistant of 202610240700 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202701010200_allocation_of_prepaid_expense.sql" >/dev/null
# The rate by a loaded declaration (202701010300) replaces shipment_item_rate_date of 202609279100 and approve_shipment_cost
# of 202611160100 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202701010300_rate_by_loaded_declaration.sql" >/dev/null
# Shelf life by the product card (202701010400) replaces the stock view of 202609278300 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202701010400_stock_shelf_life_from_product.sql" >/dev/null
# The actual arrival of the stock (202701020100) replaces assortment_free_stock of 202612071300 re-applied above. Idempotent.
"${PSQL[@]}" -f "$ROOT/supabase/migrations/202701020100_idle_stock_actual_arrival.sql" >/dev/null

# The requests of the application against this schema (docs/regression-guards.md). Needs the packages of the project:
# without them, as in the Docker runner, the check is left out; CI must run it.
if [[ -f "$ROOT/node_modules/typescript/package.json" && -d "$ROOT/src" ]]; then
  echo "requests of the application against the schema"
  "${PSQL[@]}" -tA -f "$ROOT/scripts/db-contract-catalog.sql" > "$WORKDIR/contract.json"
  node --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$ROOT/scripts/check-db-contract.mts" "$WORKDIR/contract.json"
elif [[ -n "${CI:-}" ]]; then
  echo "The check of the application's requests needs the project's packages: run pnpm install first" >&2
  exit 1
fi

# Every test also carries supabase/tests/guards/disclosure.sql: it runs just before the test's final rollback, on the data
# the test created, and calls the public functions the test mentions.
# The disclosure guard and the random walk make the run half as long again, and they give the same answer wherever they run:
# the Docker runners, which repeat this suite twice, set NEXUS_TEST_GUARDS=off. The job `database` runs them.
guarded() {
  if [[ "${NEXUS_TEST_GUARDS:-on}" == "off" ]]; then
    sed "s|^\\\\ir *|\\\\i $ROOT/supabase/tests/|" "$1"
    return
  fi
  local functions
  functions="$({ grep -ohE 'public\.[a-z_0-9]+ ?\(' "$1" || true; } | sed -E 's/^public\.//; s/ ?\($//' | sort -u | paste -sd, -)"
  awk -v dir="$ROOT/supabase/tests/" -v functions="$functions" -v name="$(basename "$1" .test.sql)" '
    { if (sub(/^\\ir +/, "")) $0 = "\\i " dir $0; line[NR] = $0; if ($0 ~ /^rollback *;/) last = NR }
    END { for (i = 1; i <= NR; i++) {
      if (i == last) { print "\\set guard_test " name; print "\\set guard_functions \047" functions "\047"; print "\\i " dir "guards/disclosure.sql" }
      print line[i] } }' "$1"
}
for test_file in "$ROOT"/supabase/tests/*.test.sql; do
  if [[ "${NEXUS_TEST_GUARDS:-on}" == "off" && "$test_file" == */operations_walk.test.sql ]]; then
    continue
  fi
  echo "test: $(basename "$test_file")"
  guarded "$test_file" > "$WORKDIR/$(basename "$test_file")"
  "${PSQL[@]}" -v repo_root="$ROOT" -o /dev/null -f "$WORKDIR/$(basename "$test_file")"
done

echo "test: confirmed-order reservation replacement under concurrency"
node "$ROOT/scripts/test-reservation-replacement-concurrency.mjs" "${PSQL[@]}"
echo "test: Telegram delivery under concurrency"
node "$ROOT/scripts/test-telegram-notifications-concurrency.mjs" "${PSQL[@]}"
echo "test: partial payments under concurrency"
node "$ROOT/scripts/test-payables-concurrency.mjs" "${PSQL[@]}"
echo "test: inventory counts under concurrency"
node "$ROOT/scripts/test-inventory-count-concurrency.mjs" "${PSQL[@]}"
echo "test: cost calculation and approval under concurrent source edits"
node "$ROOT/scripts/test-cost-concurrency.mjs" "${PSQL[@]}"

echo "test: current document evidence under concurrent source edits"
node "$ROOT/scripts/test-source-integrity-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-ocr-recovery-concurrency.mjs" "${PSQL[@]}"

echo "test: order fulfillment under concurrency (duplicates and cancellation)"
node "$ROOT/scripts/test-historical-sales-concurrency.mjs" "${PSQL[@]}"
"${PSQL[@]}" -f "$ROOT/supabase/tests/fixtures/order_fulfillment.sql" >/dev/null
fulfill_pids=()
for i in $(seq 1 10); do
  "${PSQL[@]}" -tA -c "set role authenticated; select set_config('request.jwt.claim.sub','ef000000-0000-4000-8000-000000000001',false); select public.fulfill_customer_order(id) from tests.fulfillment_context where k='sale';" \
    >"$WORKDIR/fulfill_$i.out" 2>&1 &
  fulfill_pids+=("$!")
done
for pid in "${fulfill_pids[@]}"; do
  if ! wait "$pid"; then cat "$WORKDIR"/fulfill_*.out; exit 1; fi
done
"${PSQL[@]}" -tA -c "set role authenticated; select set_config('request.jwt.claim.sub','ef000000-0000-4000-8000-000000000001',false); select public.fulfill_customer_order(id) from tests.fulfillment_context where k='other';" >"$WORKDIR/ship_race.out" 2>&1 &
ship_pid=$!
"${PSQL[@]}" -tA -c "set role authenticated; select set_config('request.jwt.claim.sub','ef000000-0000-4000-8000-000000000001',false); select public.cancel_customer_order(id,'Synthetic race') from tests.fulfillment_context where k='other';" >"$WORKDIR/cancel_race.out" 2>&1 &
cancel_pid=$!
ship_ok=0; cancel_ok=0
if wait "$ship_pid"; then ship_ok=1; fi
if wait "$cancel_pid"; then cancel_ok=1; fi
if [[ $((ship_ok + cancel_ok)) != 1 ]]; then cat "$WORKDIR/ship_race.out" "$WORKDIR/cancel_race.out"; exit 1; fi
"${PSQL[@]}" -f "$ROOT/supabase/tests/order_fulfillment_concurrency_check.sql" >/dev/null

# Parallel server calls for one employee must not exceed the daily assistant limit (accounting RPCs
# are executable only by service_role, the Nexus server key): the reservation
# locks the user's day row, so exactly daily_request_limit of 30 concurrent requests succeed.
echo "test: agent daily limit under concurrency"
"${PSQL[@]}" -f "$ROOT/supabase/tests/agent_concurrency_setup.sql" >/dev/null
for i in $(seq 1 30); do
  "${PSQL[@]}" -tA -c "set role service_role; select 'run:'||run_id from public.agent_reserve_run('ac000000-0000-4000-8000-000000000001','web',null,1000);" \
    >"$WORKDIR/agent_$i.out" 2>&1 &
done
wait
granted=$(cat "$WORKDIR"/agent_*.out | grep -cE '^run:[0-9a-f-]{36}$' || true)
limited=$(cat "$WORKDIR"/agent_*.out | grep -c 'AGENT_DAILY_LIMIT' || true)
"${PSQL[@]}" -v ON_ERROR_STOP=1 -v granted="$granted" -v limited="$limited" -f "$ROOT/supabase/tests/agent_concurrency_check.sql" >/dev/null
echo "test: agent monthly budget under concurrency"
# The monthly budget is reserved under a row lock as well: with room for exactly 7 more reservations,
# 7 of 30 parallel requests succeed and the rest are refused by the budget.
"${PSQL[@]}" -f "$ROOT/supabase/tests/agent_concurrency_budget_setup.sql" >/dev/null
for i in $(seq 1 30); do
  "${PSQL[@]}" -tA -c "set role service_role; select 'run:'||run_id from public.agent_reserve_run('ac000000-0000-4000-8000-000000000001','web',null,1000);" \
    >"$WORKDIR/budget_$i.out" 2>&1 &
done
wait
granted=$(cat "$WORKDIR"/budget_*.out | grep -cE '^run:[0-9a-f-]{36}$' || true)
limited=$(cat "$WORKDIR"/budget_*.out | grep -c 'AGENT_MONTHLY_BUDGET' || true)
"${PSQL[@]}" -v ON_ERROR_STOP=1 -v granted="$granted" -v limited="$limited" -f "$ROOT/supabase/tests/agent_concurrency_budget_check.sql" >/dev/null
echo "test: agent settlement of abandoned runs under concurrency"
# Abandoned runs are charged their whole reservation by the next reservation; a late finish replaces
# the estimate. Ten late finishes race with ten reservations: each run's money is counted once.
"${PSQL[@]}" -f "$ROOT/supabase/tests/agent_concurrency_settle_setup.sql" >/dev/null
for i in $(seq 1 10); do
  "${PSQL[@]}" -tA -c "set role service_role; select 'run:'||run_id from public.agent_reserve_run('ac000000-0000-4000-8000-000000000001','web',null,1000);" \
    >"$WORKDIR/settle_reserve_$i.out" 2>&1 &
  "${PSQL[@]}" -tA -c "set role service_role; select public.agent_finish_run('ac000000-0000-4000-8000-000000000001',s.run_id,s.token,'failed','AGENT_PROVIDER_ERROR',false,'openai','m',1,0,50,10,300,'[]') from tests.agent_stale s where s.n=$i; select 'fin:ok';" \
    >"$WORKDIR/settle_finish_$i.out" 2>&1 &
done
wait
reserved=$(cat "$WORKDIR"/settle_reserve_*.out | grep -cE '^run:[0-9a-f-]{36}$' || true)
finished=$(cat "$WORKDIR"/settle_finish_*.out | grep -cE '^fin:ok$' || true)
"${PSQL[@]}" -v ON_ERROR_STOP=1 -v finished="$finished" -v reserved="$reserved" -f "$ROOT/supabase/tests/agent_concurrency_settle_check.sql" >/dev/null

echo "test: Telegram update claimed once under concurrency"
# Two workers or a redelivery may hand the same update to Nexus at the same time: exactly one claim.
for i in $(seq 1 10); do
  "${PSQL[@]}" -tA -c "set role service_role; select 'claim:'||coalesce(public.telegram_claim_update(990001,880001),'none');" \
    >"$WORKDIR/claim_$i.out" 2>&1 &
done
wait
claimed=$(cat "$WORKDIR"/claim_*.out | grep -cE '^claim:[0-9a-f]{64}$' || true)
refused=$(cat "$WORKDIR"/claim_*.out | grep -c '^claim:none$' || true)
if [[ "$claimed" != "1" || "$refused" != "9" ]]; then
  echo "Telegram update claimed $claimed times, refused $refused times; expected 1 and 9" >&2
  exit 1
fi

echo "test: shipment numbers under concurrency"
"${PSQL[@]}" -f "$ROOT/supabase/tests/shipment_number_concurrency_setup.sql" >/dev/null
shipment_jobs=()
for i in $(seq 1 30); do
  "${PSQL[@]}" -tA -f "$ROOT/supabase/tests/shipment_number_concurrency_call.sql" \
    >"$WORKDIR/shipment_$i.out" 2>&1 &
  shipment_jobs+=("$!")
done
for job in "${shipment_jobs[@]}"; do
  if ! wait "$job"; then
    cat "$WORKDIR"/shipment_*.out >&2
    exit 1
  fi
done
"${PSQL[@]}" -f "$ROOT/supabase/tests/shipment_number_concurrency_check.sql" >/dev/null

echo "database tests passed"
node "$ROOT/scripts/test-assistant-operation-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-receivables-import-concurrency.mjs" "${PSQL[@]}"

node "$ROOT/scripts/test-shipment-drive-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-receiving-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-returns-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-decisions-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-cancellation-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-expenses-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-expense-confirmation-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-allocation-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-cost-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-cost-approval-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-expense-cancellation-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-expense-reversal-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-expense-payment-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-assistant-document-access-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-customs-match-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-exact-allocation-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-calculator-schema-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-calculator-fields-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-replenishment-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-order-date-concurrency.mjs" "${PSQL[@]}"
node "$ROOT/scripts/test-monitoring-concurrency.mjs" "${PSQL[@]}"

node "$ROOT/scripts/test-freight-concurrency.mjs" "${PSQL[@]}"
