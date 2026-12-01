import type { LedgerMatchStatus, ReconciliationStatus } from "@/lib/transport/types";

const STATUS_CLASS: Record<ReconciliationStatus | LedgerMatchStatus, string> = {
  Paid: "badge-paid",
  Matched: "badge-paid",
  "Admin Verified": "badge-paid",
  "Partially Paid": "badge-partial",
  Pending: "badge-pending",
  Unmatched: "badge-pending",
  Ignored: "badge-pending",
  Mismatch: "badge-mismatch",
  Advance: "badge-advance",
  "Allocation Review Required": "badge-review",
};

export function StatusBadge({ status }: { status: ReconciliationStatus | LedgerMatchStatus }) {
  return <span className={`status-badge ${STATUS_CLASS[status] || "badge-pending"}`}>{status}</span>;
}
