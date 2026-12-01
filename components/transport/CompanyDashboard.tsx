"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Bus,
  CalendarDays,
  ChevronRight,
  Search,
  UserCheck,
  Wallet,
} from "lucide-react";
import type {
  CompanyDashboardData,
  ImportBatch,
  MatchedMisTransaction,
  ReconciliationStatus,
  Trip,
} from "@/lib/transport/types";
import { dateLabel, keyName, keyReg, money, monthLabel } from "@/lib/transport/utils";
import { StatusBadge } from "./StatusBadge";

type Props = {
  dashboard: CompanyDashboardData;
  monthFilter: string;
  routeHistoryState: "loading" | "ready" | "error";
  trips: Trip[];
  batches: ImportBatch[];
  isAdmin: boolean;
  canPersistOverrides: boolean;
  onSelectVendor: (vendorId: string) => void;
  onMonthFilterChange: (m: string) => void;
  onDeleteMonthData?: (monthKey: string, batchId?: string) => Promise<void>;
  onSaveAllocation: (
    txId: string,
    vendorId: string | null,
    monthKey: string | null,
    status: "confirmed" | "ignored",
    notes: string
  ) => Promise<void>;
};

const STATUS_FILTERS: ("All" | ReconciliationStatus)[] = [
  "All",
  "Paid",
  "Partially Paid",
  "Pending",
  "Mismatch",
  "Advance",
  "Allocation Review Required",
];

const LEDGER_PAGE_SIZE = 50;

export function CompanyDashboard({
  dashboard,
  monthFilter,
  routeHistoryState,
  trips,
  batches,
  isAdmin,
  canPersistOverrides,
  onSelectVendor,
  onMonthFilterChange,
  onDeleteMonthData,
  onSaveAllocation,
}: Props) {
  const [deletingMonth, setDeletingMonth] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | ReconciliationStatus>("All");
  const [activeLedgerTab, setActiveLedgerTab] = useState<"directory" | "review" | "ledger">("directory");
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerPage, setLedgerPage] = useState(1);
  const [draftVendor, setDraftVendor] = useState<Record<string, string>>({});
  const [draftMonth, setDraftMonth] = useState<Record<string, string>>({});
  const [savingTxId, setSavingTxId] = useState<string | null>(null);
  const [vendorSearch, setVendorSearch] = useState<Record<string, string>>({});
  const [vendorDropdownOpen, setVendorDropdownOpen] = useState<string | null>(null);

  // Month-aware KPIs
  const kpis = useMemo(() => {
    if (monthFilter === "all") {
      return {
        vendors: dashboard.vendorCount,
        trips: dashboard.totalTrips,
        payable: dashboard.totalPayable,
        paid: dashboard.totalConfirmedPaid,
        pending: dashboard.totalPending,
        advances: dashboard.totalAdvances,
        mismatches: dashboard.mismatchCount,
        reviews: dashboard.reviewRequiredCount,
        importStatus: dashboard.latestImportStatus,
        netPayable: dashboard.totalNetPayable ?? 0,
        runningBalance: dashboard.runningNetBalance ?? 0,
      };
    }
    const mSummary = dashboard.monthlySummary.find((m) => m.monthKey === monthFilter);
    const activeVendors = dashboard.vendorProfiles.filter((vp) =>
      vp.monthlyReconciliation.some((r) => r.monthKey === monthFilter)
    );
    return {
      vendors: activeVendors.length,
      trips: mSummary?.routeCount || 0,
      payable: mSummary?.payableAfterTds || 0,
      paid: mSummary?.confirmedPaid || 0,
      pending: mSummary?.pendingAmount || 0,
      advances: mSummary?.effectiveAdvance || 0,
      mismatches: mSummary?.mismatchCount || 0,
      reviews: mSummary?.reviewCount || 0,
      importStatus: mSummary?.importStatus || "Not imported",
      netPayable: mSummary?.netPayableTarget ?? 0,
      runningBalance: 0,
    };
  }, [dashboard, monthFilter]);

  const visibleVendors = useMemo(() => {
    const qKey = keyName(search);
    const qReg = keyReg(search);
    return dashboard.vendorProfiles.filter((vp) => {
      const monthRow =
        monthFilter === "all"
          ? null
          : vp.monthlyReconciliation.find((r) => r.monthKey === monthFilter);
      if (monthFilter !== "all" && !monthRow) return false;

      const effectiveStatus = monthRow ? monthRow.status : vp.overallStatus;
      if (statusFilter !== "All" && effectiveStatus !== statusFilter) return false;

      if (!qKey && !qReg) return true;
      const matchesName = keyName(vp.vendor.vendor_name).includes(qKey);
      const matchesDriver = vp.drivers.some((d) => keyName(d).includes(qKey));
      const matchesVehicle =
        qReg.length >= 2 && vp.vehicles.some((v) => keyReg(v.registration).includes(qReg));
      return matchesName || matchesDriver || matchesVehicle;
    });
  }, [dashboard.vendorProfiles, monthFilter, statusFilter, search]);

  const vehicleMatches = useMemo(() => {
    if (search.trim().length < 3) return [];
    const qReg = keyReg(search);
    if (!qReg) return [];
    return trips
      .filter(
        (t) =>
          t.company_id === dashboard.company.id &&
          (monthFilter === "all" || t.month_key === monthFilter) &&
          keyReg(t.vehicle_registration || "").includes(qReg)
      )
      .slice(0, 60);
  }, [trips, dashboard.company.id, monthFilter, search]);

  const filteredMisLedger = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return dashboard.companyMisLedger.filter((m) => {
      if (
        monthFilter !== "all" &&
        m.matchedMonth !== monthFilter &&
        (m.tx.transaction_date || "").slice(0, 7) !== monthFilter
      ) {
        return false;
      }
      if (!q) return true;
      return [
        m.tx.transaction_date,
        m.vendorName,
        m.tx.party_name,
        m.tx.description,
        m.tx.remarks,
        m.reference,
        m.matchedMonth,
        m.matchingStatus,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [dashboard.companyMisLedger, monthFilter, ledgerSearch]);

  const ledgerPageCount = Math.max(1, Math.ceil(filteredMisLedger.length / LEDGER_PAGE_SIZE));
  const safeLedgerPage = Math.min(ledgerPage, ledgerPageCount);
  const visibleLedgerRows = filteredMisLedger.slice(
    (safeLedgerPage - 1) * LEDGER_PAGE_SIZE,
    safeLedgerPage * LEDGER_PAGE_SIZE
  );

  async function resolveQueueItem(item: MatchedMisTransaction) {
    const vId = draftVendor[item.tx.id] ?? item.vendorId ?? item.candidateVendorIds[0] ?? "";
    const mKey = draftMonth[item.tx.id] ?? item.candidateMonths[0] ?? "";
    if (!vId || !mKey) return;
    setSavingTxId(item.tx.id);
    await onSaveAllocation(
      item.tx.id,
      vId,
      mKey,
      "confirmed",
      "Resolved from Company Review Queue"
    );
    setSavingTxId(null);
  }

  async function ignoreQueueItem(item: MatchedMisTransaction) {
    setSavingTxId(item.tx.id);
    await onSaveAllocation(
      item.tx.id,
      null,
      null,
      "ignored",
      "Marked non-transport / ignored"
    );
    setSavingTxId(null);
  }

  return (
    <>
      {/* Company-wise KPIs */}
      <section className="transport-kpis">
        <Kpi label="Vendors" value={kpis.vendors.toLocaleString("en-IN")} />
        <Kpi label="Trips" value={kpis.trips.toLocaleString("en-IN")} />
        <Kpi label="Payable (after TDS)" value={money(kpis.payable)} />
        <Kpi label="Counted paid" value={money(kpis.paid)} tone="green" />
        <Kpi label="Pending" value={money(kpis.pending)} tone={kpis.pending > 5 ? "orange" : "green"} />
        <Kpi label="Advances" value={money(kpis.advances)} tone="blue" />
        <Kpi label="Net Payable" value={money(kpis.netPayable)} />
        <Kpi label="Running Balance" value={money(kpis.runningBalance)} tone={kpis.runningBalance > 5 ? "orange" : "green"} />
        <Kpi
          label="Mismatches / Review"
          value={`${kpis.mismatches} mismatch · ${kpis.reviews} review`}
          tone={kpis.mismatches > 0 ? "red" : kpis.reviews > 0 ? "orange" : undefined}
        />
        <Kpi label="Monthly import status" value={kpis.importStatus} />
      </section>

      {/* Main Navigation Tabs within Company Dashboard */}
      <div className="section-tabs">
        <button
          type="button"
          className={`tab-pill ${activeLedgerTab === "directory" ? "active" : ""}`}
          onClick={() => setActiveLedgerTab("directory")}
        >
          Vendor Directory ({visibleVendors.length})
        </button>
        <button
          type="button"
          className={`tab-pill ${activeLedgerTab === "review" ? "active" : ""}`}
          onClick={() => setActiveLedgerTab("review")}
        >
          Allocation Review Queue ({dashboard.companyReviewQueue.length})
        </button>
        <button
          type="button"
          className={`tab-pill ${activeLedgerTab === "ledger" ? "active" : ""}`}
          onClick={() => setActiveLedgerTab("ledger")}
        >
          Company MIS Ledger ({dashboard.companyMisLedger.length.toLocaleString("en-IN")})
        </button>
      </div>

      {/* Vendor Directory */}
      {activeLedgerTab === "directory" && (
        <section className="vendor-list-card">
          <div className="list-head">
            <div>
              <h2>Vendor Directory — {dashboard.company.name}</h2>
              <p>
                Kisi bhi vendor par click karein — complete vendor profile, monthly reconciliation, trip history aur MIS ledger ek hi jagah khulega.
              </p>
            </div>
            <div className="vendor-search">
              <Search size={15} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search vendor, driver, or cab no. e.g. 6430"
              />
            </div>
          </div>

          <div className="status-filter-row">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                className={`filter-chip ${statusFilter === st ? "active" : ""}`}
                onClick={() => setStatusFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>

          {vehicleMatches.length > 0 && (
            <section className="data-card vehicle-results">
              <h3>
                <Bus size={17} /> Vehicle search results ({vehicleMatches.length})
              </h3>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Cab No.</th>
                      <th>Vendor / Driver</th>
                      <th>Date</th>
                      <th>Trip ID</th>
                      <th>Direction</th>
                      <th>Rate</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vehicleMatches.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <b>{t.vehicle_registration}</b>
                        </td>
                        <td>{t.vendor_name || "—"}</td>
                        <td>{dateLabel(t.trip_date)}</td>
                        <td>{t.trip_id}</td>
                        <td>{t.trip_direction || "—"}</td>
                        <td>{money(Number(t.slab_rate || 0))}</td>
                        <td>
                          {t.vendor_id ? (
                            <button
                              type="button"
                              className="outline-btn btn-xs"
                              onClick={() => onSelectVendor(t.vendor_id!)}
                            >
                              Open Vendor
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {visibleVendors.length > 0 ? (
            <div className="table-scroll" style={{ marginTop: 14 }}>
              <table className="directory-table">
                <thead>
                  <tr>
                    <th>Vendor & Vehicles</th>
                    <th>Trips (Excel / Route)</th>
                    <th>Payable</th>
                    <th>Advance</th>
                    <th>Counted Paid</th>
                    <th>Pending</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {visibleVendors.map((vp) => {
                    const monthRow =
                      monthFilter === "all"
                        ? null
                        : vp.monthlyReconciliation.find((r) => r.monthKey === monthFilter);
                    const excelTrips = monthRow
                      ? monthRow.excelTripCount
                      : vp.monthlyReconciliation.reduce((sum, row) => sum + row.excelTripCount, 0);
                    const routeTrips = monthRow
                      ? monthRow.routeTripCount
                      : vp.monthlyReconciliation.reduce((sum, row) => sum + row.routeTripCount, 0);
                    const tripsCount = monthRow
                      ? Math.max(excelTrips, routeTrips)
                      : vp.totalTrips;
                    const payable = monthRow ? monthRow.payableAfterTds : vp.totalPayable;
                    const adv = monthRow ? monthRow.effectiveAdvance : vp.totalAdvance;
                    const paid = monthRow ? monthRow.confirmedPaid : vp.totalConfirmedPaid;
                    const pending = monthRow ? monthRow.pendingAmount : vp.totalPending;
                    const status = monthRow ? monthRow.status : vp.overallStatus;

                    return (
                      <tr
                        key={vp.vendor.id}
                        className="clickable-row"
                        onClick={() => onSelectVendor(vp.vendor.id)}
                      >
                        <td>
                          <div className="vendor-row-name">
                            <span className="vendor-avatar-sm">
                              {vp.vendor.vendor_name.slice(0, 1).toUpperCase()}
                            </span>
                            <div>
                              <b>{vp.vendor.vendor_name}</b>
                              <div className="muted-small">
                                {vp.vehicles.length
                                  ? vp.vehicles.slice(0, 3).map((v) => v.registration).join(", ") +
                                    (vp.vehicles.length > 3 ? ` +${vp.vehicles.length - 3}` : "")
                                  : "No vehicle"}
                                {vp.monthlyReconciliation.length
                                  ? ` · ${vp.monthlyReconciliation.length} month(s)`
                                  : ""}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <b>{tripsCount.toLocaleString("en-IN")}</b>
                          {(excelTrips !== routeTrips || routeHistoryState !== "ready") && (
                            <div className="muted-small">
                              Excel {excelTrips.toLocaleString("en-IN")} · Routes{" "}
                              {routeHistoryState === "loading"
                                ? "loading…"
                                : routeHistoryState === "error"
                                  ? "unavailable"
                                  : routeTrips.toLocaleString("en-IN")}
                            </div>
                          )}
                        </td>
                        <td>{money(payable)}</td>
                        <td>{money(adv)}</td>
                        <td>
                          <b>{money(paid)}</b>
                        </td>
                        <td>
                          <b>{money(pending)}</b>
                        </td>
                        <td>
                          <StatusBadge status={status} />
                          {vp.reviewCount > 0 && (
                            <div className="muted-small">{vp.reviewCount} review</div>
                          )}
                        </td>
                        <td className="row-arrow">
                          <span className="view-profile-link">
                            Profile <ChevronRight size={14} />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              {dashboard.vendorProfiles.length
                ? "Current search ya status filter se koi vendor match nahi hua."
                : "Is company ka transport data abhi upload nahi hua. Upar se Excel workbook upload karein."}
            </div>
          )}
        </section>
      )}

      {/* Company Allocation Review Queue */}
      {activeLedgerTab === "review" && (
        <section className="data-card">
          <div className="card-head-row">
            <div>
              <h3>
                <AlertTriangle size={17} /> Allocation Review Queue ({dashboard.companyReviewQueue.length})
              </h3>
              <p className="muted-small">
                Yeh MIS entries vendor ya payable month ke liye 100% certain nahi thin. System ne guess nahi kiya.
                {!canPersistOverrides &&
                  isAdmin &&
                  " (Permanent DB save ke liye migration_v4_transport_phase2.sql apply karein.)"}
              </p>
            </div>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>MIS Party</th>
                  <th>Amount</th>
                  <th>Description / Remarks</th>
                  <th>Reference</th>
                  <th>Reason</th>
                  <th>Resolve (Admin)</th>
                </tr>
              </thead>
              <tbody>
                {dashboard.companyReviewQueue.map((item) => {
                  const chosenVendorId =
                    draftVendor[item.tx.id] ?? item.vendorId ?? item.candidateVendorIds[0] ?? "";
                  const selectedProfile = dashboard.vendorProfiles.find(
                    (vp) => vp.vendor.id === chosenVendorId
                  );
                  const vendorMonths = selectedProfile
                    ? selectedProfile.monthlyReconciliation.map((r) => r.monthKey)
                    : dashboard.monthlySummary.map((m) => m.monthKey);
                  const chosenMonth =
                    draftMonth[item.tx.id] ?? item.candidateMonths[0] ?? vendorMonths[0] ?? "";

                  return (
                    <tr key={item.tx.id}>
                      <td>{dateLabel(item.tx.transaction_date)}</td>
                      <td>{item.tx.party_name || "—"}</td>
                      <td>
                        <b>{money(Number(item.tx.amount))}</b>
                      </td>
                      <td className="wrap-cell">
                        <div>{item.tx.description || "—"}</div>
                        {item.tx.remarks && <small className="muted-small">{item.tx.remarks}</small>}
                      </td>
                      <td>{item.reference}</td>
                      <td className="wrap-cell">{item.matchReason}</td>
                      <td>
                        {isAdmin ? (
                          <div className="inline-assign">
                            <div className="vendor-search-mini">
                              <input
                                value={vendorSearch[item.tx.id] ?? 
                                  (dashboard.vendorProfiles.find(v => v.vendor.id === chosenVendorId)?.vendor.vendor_name ?? "")}
                                onChange={(e) => {
                                  setVendorSearch(prev => ({ ...prev, [item.tx.id]: e.target.value }));
                                  setVendorDropdownOpen(item.tx.id);
                                }}
                                onFocus={() => setVendorDropdownOpen(item.tx.id)}
                                placeholder="Search vendor…"
                                className="mini-search-input"
                              />
                              {vendorDropdownOpen === item.tx.id && (
                                <div className="vendor-mini-dropdown">
                                  {dashboard.vendorProfiles
                                    .filter(vp => !vendorSearch[item.tx.id] || 
                                      vp.vendor.vendor_name.toLowerCase().includes((vendorSearch[item.tx.id] ?? "").toLowerCase()))
                                    .slice(0, 10)
                                    .map(vp => (
                                      <div
                                        key={vp.vendor.id}
                                        className="vendor-mini-option"
                                        onClick={() => {
                                          setDraftVendor(prev => ({ ...prev, [item.tx.id]: vp.vendor.id }));
                                          setVendorSearch(prev => ({ ...prev, [item.tx.id]: vp.vendor.vendor_name }));
                                          setVendorDropdownOpen(null);
                                        }}
                                      >
                                        {vp.vendor.vendor_name}
                                      </div>
                                    ))}
                                  {!dashboard.vendorProfiles.some(vp => !vendorSearch[item.tx.id] || 
                                    vp.vendor.vendor_name.toLowerCase().includes((vendorSearch[item.tx.id] ?? "").toLowerCase())) && (
                                    <div className="vendor-mini-option muted-small">No match</div>
                                  )}
                                </div>
                              )}
                            </div>
                            <select
                              value={chosenMonth}
                              onChange={(e) =>
                                setDraftMonth((prev) => ({
                                  ...prev,
                                  [item.tx.id]: e.target.value,
                                }))
                              }
                            >
                              <option value="">Select month</option>
                              {vendorMonths.map((mk) => (
                                <option key={mk} value={mk}>
                                  {monthLabel(mk)}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="primary-btn btn-xs"
                              disabled={!chosenVendorId || !chosenMonth || savingTxId === item.tx.id}
                              onClick={() => void resolveQueueItem(item)}
                            >
                              <UserCheck size={13} /> Confirm
                            </button>
                            <button
                              type="button"
                              className="outline-btn btn-xs"
                              disabled={savingTxId === item.tx.id}
                              onClick={() => void ignoreQueueItem(item)}
                            >
                              Ignore
                            </button>
                          </div>
                        ) : (
                          <span className="muted-small">Admin review pending</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!dashboard.companyReviewQueue.length && (
              <p className="empty-state">Is company mein koi uncertain allocation review item nahi hai.</p>
            )}
          </div>
        </section>
      )}

      {/* Company MIS Ledger */}
      {activeLedgerTab === "ledger" && (
        <section className="data-card">
          <div className="card-head-row">
            <div>
              <h3>
                <Wallet size={17} /> Company MIS Ledger ({filteredMisLedger.length.toLocaleString("en-IN")})
              </h3>
              <p className="muted-small">
                Is company ke saare Supabase MIS transactions aur unka auto-matching status.
              </p>
            </div>
            <div className="vendor-search">
              <Search size={14} />
              <input
                value={ledgerSearch}
                onChange={(e) => {
                  setLedgerSearch(e.target.value);
                  setLedgerPage(1);
                }}
                placeholder="Search party, remarks, ref…"
              />
            </div>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Company</th>
                  <th>Matched Vendor</th>
                  <th>Amount</th>
                  <th>Type</th>
                  <th>Description</th>
                  <th>Remarks</th>
                  <th>Reference</th>
                  <th>Matched Month</th>
                  <th>Matching Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleLedgerRows.map((m) => (
                  <tr key={m.tx.id}>
                    <td>{dateLabel(m.tx.transaction_date)}</td>
                    <td>{dashboard.company.code}</td>
                    <td>
                      {m.vendorId ? (
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => onSelectVendor(m.vendorId!)}
                        >
                          {m.vendorName}
                        </button>
                      ) : (
                        <span>{m.tx.party_name || "—"}</span>
                      )}
                    </td>
                    <td>
                      <b>{money(Number(m.tx.amount))}</b>
                    </td>
                    <td>{m.isAdvance ? "advance" : m.tx.transaction_type}</td>
                    <td className="wrap-cell">{m.tx.description || "—"}</td>
                    <td className="wrap-cell">{m.tx.remarks || "—"}</td>
                    <td>{m.reference}</td>
                    <td>{m.matchedMonth ? monthLabel(m.matchedMonth) : "—"}</td>
                    <td>
                      <StatusBadge status={m.matchingStatus} />
                      <div className="muted-small">{m.matchReason}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visibleLedgerRows.length && (
              <p className="empty-state">Is company ke liye MIS transactions nahi mile.</p>
            )}
          </div>

          {ledgerPageCount > 1 && (
            <div className="pagination-row">
              <span className="muted-small">
                Page {safeLedgerPage} of {ledgerPageCount}
              </span>
              <div className="pagination-btns">
                <button
                  type="button"
                  className="outline-btn btn-xs"
                  disabled={safeLedgerPage <= 1}
                  onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="outline-btn btn-xs"
                  disabled={safeLedgerPage >= ledgerPageCount}
                  onClick={() => setLedgerPage((p) => Math.min(ledgerPageCount, p + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Company Monthly Reconciliation & Import Status */}
      <section className="data-card batch-card">
        <h3>
          <CalendarDays size={17} /> Month-wise MIS & Transport Reconciliation ({dashboard.company.code})
        </h3>
        <p className="muted-small">
          Company-wise monthly payable, counted paid (deduplicated), pending, mismatches aur Excel import status.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Import Status</th>
                <th>Vendors</th>
                <th>Trips</th>
                <th>Payable (after TDS)</th>
                <th>Advances</th>
                <th>Counted Paid</th>
                <th>Pending</th>
                <th>Mismatches / Review</th>
                <th>MIS Entries</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.monthlySummary.map((m) => (
                <tr key={m.monthKey} className={monthFilter === m.monthKey ? "row-active" : ""} style={{cursor:"pointer"}} onClick={() => onMonthFilterChange(m.monthKey)}>
                  <td>
                    <b>{monthLabel(m.monthKey)}</b>
                  </td>
                  <td>
                    <span
                      className={`status-badge ${
                        m.importStatus.startsWith("Completed")
                          ? "badge-paid"
                          : m.importStatus === "Failed"
                          ? "badge-mismatch"
                          : "badge-pending"
                      }`}
                    >
                      {m.importStatus}
                    </span>
                    {m.batchCount > 0 && (
                      <div className="muted-small">{m.batchCount} batch(es)</div>
                    )}
                  </td>
                  <td>{m.vendorCount}</td>
                  <td>{m.routeCount.toLocaleString("en-IN")}</td>
                  <td>{money(m.payableAfterTds)}</td>
                  <td>{money(m.effectiveAdvance)}</td>
                  <td>
                    <b>{money(m.confirmedPaid)}</b>
                  </td>
                  <td>
                    <b>{money(m.pendingAmount)}</b>
                  </td>
                  <td>
                    {m.mismatchCount > 0 ? (
                      <StatusBadge status="Mismatch" />
                    ) : m.reviewCount > 0 ? (
                      <StatusBadge status="Allocation Review Required" />
                    ) : (
                      <span className="muted-small">Clean</span>
                    )}
                    {(m.mismatchCount > 0 || m.reviewCount > 0) && (
                      <div className="muted-small">
                        {m.mismatchCount} mismatch · {m.reviewCount} review
                      </div>
                    )}
                  </td>
                  <td>
                    {m.misCount.toLocaleString("en-IN")}
                    {m.misCount > 0 && (
                      <div className="muted-small">Paid: {money(m.misPaidTotal)}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!dashboard.monthlySummary.length && (
            <p className="empty-state">Is company ke liye abhi month-wise record nahi mila.</p>
          )}
        </div>
      </section>

      {/* Import History */}
      <section className="data-card batch-card">
        <h3>
          <CalendarDays size={17} /> Transport Import History
        </h3>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>File</th>
                <th>Month</th>
                <th>Routes</th>
                <th>Inserted</th>
                <th>Duplicates</th>
                <th>Payments</th>
                <th>Status</th>
                {isAdmin && onDeleteMonthData && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {batches
                .filter((b) => b.company_id === dashboard.company.id)
                .map((b) => (
                  <tr key={b.id}>
                    <td>{new Date(b.created_at).toLocaleString("en-IN")}</td>
                    <td>{b.file_name}</td>
                    <td>{monthLabel(b.month_key)}</td>
                    <td>{b.route_rows}</td>
                    <td>{b.routes_inserted}</td>
                    <td>{b.routes_duplicate}</td>
                    <td>{b.payments_inserted}</td>
                    <td>
                      <span
                        className={`status-badge ${
                          b.status === "completed"
                            ? "badge-paid"
                            : b.status === "failed"
                            ? "badge-mismatch"
                            : "badge-pending"
                        }`}
                      >
                        {b.status}
                      </span>
                    </td>
                    {isAdmin && onDeleteMonthData && (
                      <td>
                        <button
                          type="button"
                          className="outline-btn btn-xs btn-danger"
                          disabled={deletingMonth === b.month_key}
                          onClick={async () => {
                            if (!confirm(`Delete all transport data for ${monthLabel(b.month_key)}? This cannot be undone.`)) return;
                            setDeletingMonth(b.month_key);
                            await onDeleteMonthData(b.month_key, b.id);
                            setDeletingMonth(null);
                          }}
                        >
                          {deletingMonth === b.month_key ? "Deleting…" : "🗑 Delete Month"}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
          {!batches.some((b) => b.company_id === dashboard.company.id) && (
            <p className="empty-state">No transport imports yet.</p>
          )}
        </div>
      </section>
    </>
  );
}

function Kpi({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "green" | "orange" | "red" | "blue";
}) {
  return (
    <div className={`transport-kpi ${tone ? `kpi-${tone}` : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
