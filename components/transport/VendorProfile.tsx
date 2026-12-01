"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bus,
  Download,
  FileSpreadsheet,
  Search,
  UserCheck,
  Wallet,
} from "lucide-react";
import type { MatchedMisTransaction, VendorProfileData } from "@/lib/transport/types";
import { dateLabel, downloadCsv, formatRouteLabel, money, monthLabel } from "@/lib/transport/utils";
import { StatusBadge } from "./StatusBadge";

type Props = {
  profile: VendorProfileData;
  monthFilter: string;
  routeHistoryState: "loading" | "ready" | "error";
  onMonthFilterChange: (m: string) => void;
  isAdmin: boolean;
  canPersistOverrides: boolean;
  onSaveAllocation: (
    txId: string,
    vendorId: string | null,
    monthKey: string | null,
    status: "confirmed" | "ignored",
    notes: string
  ) => Promise<void>;
  onBack: () => void;
};

type SectionTab = "all" | "reconciliation" | "trips" | "ledger";
const PAGE_SIZE = 50;

export function VendorProfile({
  profile,
  monthFilter,
  routeHistoryState,
  onMonthFilterChange,
  isAdmin,
  canPersistOverrides,
  onSaveAllocation,
  onBack,
}: Props) {
  const [section, setSection] = useState<SectionTab>("reconciliation");
  const [tripQuery, setTripQuery] = useState("");
  const [tripPage, setTripPage] = useState(1);
  const [ledgerQuery, setLedgerQuery] = useState("");
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState("all");
  const [ledgerPage, setLedgerPage] = useState(1);
  const [allocationDrafts, setAllocationDrafts] = useState<Record<string, string>>({});
  const [savingTxId, setSavingTxId] = useState<string | null>(null);

  const availableMonths = useMemo(
    () => profile.monthlyReconciliation.map((r) => r.monthKey),
    [profile.monthlyReconciliation]
  );

  // Compute view metrics respecting active monthFilter (or All months)
  const filteredRecon = useMemo(
    () =>
      monthFilter === "all"
        ? profile.monthlyReconciliation
        : profile.monthlyReconciliation.filter((r) => r.monthKey === monthFilter),
    [profile.monthlyReconciliation, monthFilter]
  );
  const routeDataGaps = useMemo(
    () => filteredRecon.filter((r) => r.excelTripCount > 0 && r.routeTripCount === 0),
    [filteredRecon]
  );

  const summary = useMemo(() => {
    if (monthFilter === "all") {
      return {
        trips: profile.totalTrips,
        slab: profile.totalSlab,
        payable: profile.totalPayable,
        tds: profile.totalTds,
        penalty: profile.totalPenalty,
        advance: profile.totalAdvance,
        misPaid: profile.totalMisPaid,
        confirmedPaid: profile.totalConfirmedPaid,
        pending: profile.totalPending,
      };
    }
    const misPaidForMonth = profile.misLedger
      .filter((m) => m.matchedMonth === monthFilter && m.isPaidOutflow)
      .reduce((s, m) => s + Number(m.tx.amount || 0), 0);
    return {
      trips: filteredRecon.reduce((s, r) => s + Math.max(r.excelTripCount, r.routeTripCount), 0),
      slab: filteredRecon.reduce((s, r) => s + r.slabAmount, 0),
      payable: filteredRecon.reduce((s, r) => s + r.payableAfterTds, 0),
      tds: filteredRecon.reduce((s, r) => s + r.tdsAmount, 0),
      penalty: filteredRecon.reduce((s, r) => s + r.penaltyAmount, 0),
      advance: filteredRecon.reduce((s, r) => s + r.effectiveAdvance, 0),
      misPaid: misPaidForMonth,
      confirmedPaid: filteredRecon.reduce((s, r) => s + r.confirmedPaid, 0),
      pending: filteredRecon.reduce((s, r) => s + r.pendingAmount, 0),
    };
  }, [monthFilter, profile, filteredRecon]);

  const filteredTrips = useMemo(() => {
    const q = tripQuery.trim().toLowerCase();
    return profile.trips.filter((t) => {
      if (monthFilter !== "all" && t.month_key !== monthFilter) return false;
      if (!q) return true;
      return [
        t.trip_id,
        t.trip_date,
        t.vehicle_registration,
        t.driver_name,
        t.vendor_name,
        t.trip_direction,
        t.office,
        t.landmark,
        t.billing_zone,
        t.source_file,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [profile.trips, monthFilter, tripQuery]);

  const filteredLedger = useMemo(() => {
    const q = ledgerQuery.trim().toLowerCase();
    return profile.misLedger.filter((m) => {
      if (monthFilter !== "all" && m.matchedMonth !== monthFilter) return false;
      if (ledgerStatusFilter !== "all" && m.matchingStatus !== ledgerStatusFilter) return false;
      if (!q) return true;
      return [
        m.tx.transaction_date,
        m.tx.party_name,
        m.tx.description,
        m.tx.remarks,
        m.reference,
        m.matchedMonth,
        m.matchReason,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [profile.misLedger, monthFilter, ledgerStatusFilter, ledgerQuery]);

  const tripPageCount = Math.max(1, Math.ceil(filteredTrips.length / PAGE_SIZE));
  const safeTripPage = Math.min(tripPage, tripPageCount);
  const visibleTrips = filteredTrips.slice((safeTripPage - 1) * PAGE_SIZE, safeTripPage * PAGE_SIZE);

  const ledgerPageCount = Math.max(1, Math.ceil(filteredLedger.length / PAGE_SIZE));
  const safeLedgerPage = Math.min(ledgerPage, ledgerPageCount);
  const visibleLedger = filteredLedger.slice(
    (safeLedgerPage - 1) * PAGE_SIZE,
    safeLedgerPage * PAGE_SIZE
  );

  async function assignMonth(item: MatchedMisTransaction) {
    const chosen = allocationDrafts[item.tx.id] || item.candidateMonths[0] || availableMonths[0] || "";
    if (!chosen) return;
    setSavingTxId(item.tx.id);
    await onSaveAllocation(
      item.tx.id,
      profile.vendor.id,
      chosen,
      "confirmed",
      `Allocated to ${chosen} from Vendor Profile`
    );
    setSavingTxId(null);
  }

  return (
    <section className="vendor-profile">
      {/* Header & Actions */}
      <div className="profile-header">
        <div className="profile-header-left">
          <button type="button" className="outline-btn" onClick={onBack}>
            <ArrowLeft size={15} /> All Vendors
          </button>
          <span className="vendor-profile-mark" aria-hidden="true">
            {profile.vendor.vendor_name.slice(0, 1).toUpperCase()}
          </span>
          <div className="vendor-heading-copy">
            <span className="profile-kicker">Vendor account</span>
            <div className="profile-title-row">
              <h2>{profile.vendor.vendor_name}</h2>
              <StatusBadge status={profile.overallStatus} />
            </div>
            <p className="profile-subtitle">
              {profile.company.name} ({profile.company.code}) ·{" "}
              {profile.vehicles.length
                ? profile.vehicles.map((v) => `${v.registration}${v.tripCount ? ` (${v.tripCount})` : ""}`).join(", ")
                : "No vehicle recorded"}{" "}
              · Driver:{" "}
              {profile.drivers.length ? profile.drivers.join(", ") : "Same as vendor / not specified"}
            </p>
          </div>
        </div>
        <div className="profile-header-right">
          <label className="compact-select">
            <span>Month view</span>
            <select
              value={monthFilter}
              onChange={(e) => {
                onMonthFilterChange(e.target.value);
                setTripPage(1);
                setLedgerPage(1);
              }}
            >
              <option value="all">All months ({availableMonths.length})</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Vendor Summary Metadata Strip */}
      <div className="vendor-identity-grid">
        <div>
          <span>Vendor name</span>
          <b>{profile.vendor.vendor_name}</b>
        </div>
        <div>
          <span>Company</span>
          <b>
            {profile.company.name} ({profile.company.code})
          </b>
        </div>
        <div>
          <span>Driver(s)</span>
          <b>{profile.drivers.length ? profile.drivers.join(", ") : profile.vendor.vendor_name}</b>
        </div>
        <div>
          <span>Vehicle(s)</span>
          <b>
            {profile.vehicles.length
              ? profile.vehicles.map((v) => v.registration).join(", ")
              : "—"}
          </b>
        </div>
      </div>

      {routeHistoryState === "ready" && routeDataGaps.length > 0 && section !== "ledger" && (
        <div className="route-data-notice" role="status">
          <Bus size={18} />
          <div>
            <b>Route details are not linked for {routeDataGaps.length} month(s)</b>
            <p>
              Excel summary mein trips hain, lekin in months ke individual route records MIS mein nahi mile:{" "}
              {routeDataGaps
                .map((r) => `${monthLabel(r.monthKey)} (${r.excelTripCount} Excel, 0 routes)`)
                .join(" · ")}.
              Route-wise verification ke liye Route List workbook import/check karein.
            </p>
          </div>
        </div>
      )}

      {/* 9 Financial & Trip Summary KPIs */}
      <div className="detail-kpis">
        <Kpi label="Total trips" value={summary.trips.toLocaleString("en-IN")} />
        <Kpi label="Total slab" value={money(summary.slab)} />
        <Kpi label="TDS" value={money(summary.tds)} />
        <Kpi label="Total payable (after TDS)" value={money(summary.payable)} />
        <Kpi label="Penalty" value={money(summary.penalty)} />
        <Kpi label="Advance (deduplicated)" value={money(summary.advance)} />
        <Kpi label="MIS paid (matched)" value={money(summary.misPaid)} tone="blue" />
        <Kpi label="Counted paid" value={money(summary.confirmedPaid)} tone="green" />
        <Kpi
          label="Pending amount"
          value={money(summary.pending)}
          tone={summary.pending > 5 ? "orange" : "green"}
        />
        <Kpi
          label="Net Payable (after adv)"
          value={money(Math.max(0, summary.payable - summary.advance))}
        />
        <Kpi
          label="Running balance"
          value={money(Math.max(0, summary.payable - summary.advance - summary.confirmedPaid))}
          tone={summary.payable - summary.advance - summary.confirmedPaid > 5 ? "orange" : "green"}
        />
      </div>

      {/* Review Alert Banner (if uncertain allocations exist) */}
      {profile.reviewItems.length > 0 && section !== "trips" && (
        <div className="review-banner">
          <div className="review-banner-head">
            <AlertTriangle size={18} />
            <div>
              <b>
                {profile.reviewItems.length} MIS transaction(s) ko Allocation Review Required hai
              </b>
              <p>
                Payment date ya remarks se payable month 100% confirm nahi hua, isliye system ne guess nahi kiya.
                {!canPersistOverrides &&
                  isAdmin &&
                  " (Persistent save ke liye migration_v4_transport_phase2.sql apply karein; abhi session-only review apply hoga.)"}
              </p>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Amount</th>
                  <th>Type</th>
                  <th>Description / Remarks</th>
                  <th>Reference</th>
                  <th>Reason</th>
                  <th>Allocate Month</th>
                </tr>
              </thead>
              <tbody>
                {profile.reviewItems.map((item) => {
                  const defaultMonth =
                    allocationDrafts[item.tx.id] ??
                    item.candidateMonths[0] ??
                    availableMonths[0] ??
                    "";
                  return (
                    <tr key={item.tx.id}>
                      <td>{dateLabel(item.tx.transaction_date)}</td>
                      <td>
                        <b>{money(Number(item.tx.amount))}</b>
                      </td>
                      <td>{item.isAdvance ? "advance" : item.tx.transaction_type}</td>
                      <td>
                        <div>{item.tx.description || "—"}</div>
                        {item.tx.remarks && <small className="muted-small">{item.tx.remarks}</small>}
                      </td>
                      <td>{item.reference}</td>
                      <td>{item.matchReason}</td>
                      <td>
                        {isAdmin ? (
                          <div className="inline-assign">
                            <select
                              value={defaultMonth}
                              onChange={(e) =>
                                setAllocationDrafts((prev) => ({
                                  ...prev,
                                  [item.tx.id]: e.target.value,
                                }))
                              }
                            >
                              <option value="">Select month</option>
                              {availableMonths.map((mk) => (
                                <option key={mk} value={mk}>
                                  {monthLabel(mk)}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="primary-btn btn-xs"
                              disabled={!defaultMonth || savingTxId === item.tx.id}
                              onClick={() => void assignMonth(item)}
                            >
                              <UserCheck size={13} />
                              {savingTxId === item.tx.id ? "Saving…" : "Confirm"}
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
          </div>
        </div>
      )}

      {/* Section Switcher */}
      <div className="section-tabs">
        <button
          type="button"
          className={`tab-pill ${section === "all" ? "active" : ""}`}
          onClick={() => setSection("all")}
          aria-pressed={section === "all"}
        >
          Full Profile
        </button>
        <button
          type="button"
          className={`tab-pill ${section === "reconciliation" ? "active" : ""}`}
          onClick={() => setSection("reconciliation")}
          aria-pressed={section === "reconciliation"}
        >
          Monthly Reconciliation ({filteredRecon.length})
        </button>
        <button
          type="button"
          className={`tab-pill ${section === "trips" ? "active" : ""}`}
          onClick={() => setSection("trips")}
          aria-pressed={section === "trips"}
          disabled={routeHistoryState !== "ready"}
        >
          {routeHistoryState === "loading"
            ? "Loading Trip History…"
            : routeHistoryState === "error"
              ? "Trip History Unavailable"
              : `Complete Trip History (${filteredTrips.length.toLocaleString("en-IN")})`}
        </button>
        <button
          type="button"
          className={`tab-pill ${section === "ledger" ? "active" : ""}`}
          onClick={() => setSection("ledger")}
          aria-pressed={section === "ledger"}
        >
          Complete MIS Ledger ({filteredLedger.length.toLocaleString("en-IN")})
        </button>
      </div>

      {/* 1. Monthly Reconciliation */}
      {(section === "all" || section === "reconciliation") && (
        <section className="data-card">
          <div className="card-head-row">
            <div>
              <h3>
                <Wallet size={17} /> Monthly Reconciliation (Excel Payable vs MIS Payments)
              </h3>
              <p className="muted-small">
                Excel Marked Paid aur MIS Paid ko joda nahi jaata; counted paid bank verification nahi hai. Excel Paid mark ho aur MIS entry na mile, to mismatch dikhega.
              </p>
            </div>
            <button
              type="button"
              className="csv-btn"
              onClick={() => {
                const rows = filteredRecon.map(r => ({
                  Month: monthLabel(r.monthKey),
                  "Excel Trips": r.excelTripCount,
                  "Route Trips": r.routeTripCount,
                  "Slab (₹)": r.slabAmount.toFixed(2),
                  "TDS (₹)": r.tdsAmount.toFixed(2),
                  "Payable after TDS (₹)": r.payableAfterTds.toFixed(2),
                  "Penalty (₹)": r.penaltyAmount.toFixed(2),
                  "Advance (₹)": r.effectiveAdvance.toFixed(2),
                  "Net Payable (₹)": r.netPayableTarget.toFixed(2),
                  "Excel Marked Paid (₹)": r.excelMarkedPaid.toFixed(2),
                  "MIS Paid (₹)": r.misPaid.toFixed(2),
                  "Counted Paid (₹)": r.confirmedPaid.toFixed(2),
                  "Pending (₹)": r.pendingAmount.toFixed(2),
                  Status: r.status,
                  Notes: r.reasons.join(" · "),
                }));
                downloadCsv(
                  `${profile.vendor.vendor_name}_reconciliation.csv`,
                  Object.keys(rows[0] || {}),
                  rows.map((row) => Object.values(row))
                );
              }}
              title="Export to CSV"
            >
              <Download size={13} /> Export CSV
            </button>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Trips (Excel / Route)</th>
                  <th>Slab</th>
                  <th>TDS</th>
                  <th>Payable</th>
                  <th>Penalty</th>
                  <th>Advance</th>
                  <th>Net Payable</th>
                  <th>Excel Marked Paid</th>
                  <th>MIS Paid</th>
                  <th>Counted Paid</th>
                  <th>Pending</th>
                  <th>Status</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {filteredRecon.map((r) => (
                  <tr key={r.monthKey} className={
                    r.status === "Paid" ? "recon-row-paid" :
                    r.status === "Partially Paid" || r.status === "Mismatch" ? "recon-row-partial" :
                    r.status === "Pending" ? "recon-row-pending" : ""
                  }>
                    <td>
                      <b>{monthLabel(r.monthKey)}</b>
                      {r.sourceFile && <div className="muted-small">{r.sourceFile}</div>}
                    </td>
                    <td>
                      {r.excelTripCount.toLocaleString("en-IN")}
                      {routeHistoryState === "loading" && r.excelTripCount > 0 ? (
                        <span className="muted-small"> / routes loading…</span>
                      ) : routeHistoryState === "error" && r.excelTripCount > 0 ? (
                        <span className="muted-small"> / route data unavailable</span>
                      ) : routeHistoryState === "ready" && r.routeTripCount !== r.excelTripCount ? (
                        <span className="muted-small"> / {r.routeTripCount.toLocaleString("en-IN")} routes</span>
                      ) : null}
                    </td>
                    <td>{money(r.slabAmount)}</td>
                    <td>{money(r.tdsAmount)}</td>
                    <td>{money(r.payableAfterTds)}</td>
                    <td>{money(r.penaltyAmount)}</td>
                    <td>
                      {money(r.effectiveAdvance)}
                      {(r.excelAdvance > 0 || r.misAdvance > 0) && (
                        <div className="muted-small">
                          Ex: {money(r.excelAdvance)} · MIS: {money(r.misAdvance)}
                        </div>
                      )}
                    </td>
                    <td>
                      <b>{money(r.netPayableTarget)}</b>
                    </td>
                    <td>{money(r.excelMarkedPaid)}</td>
                    <td>
                      {money(r.misPaid)}
                      {r.misPaidCount > 0 && (
                        <div className="muted-small">{r.misPaidCount} txn(s)</div>
                      )}
                    </td>
                    <td>
                      <b>{money(r.confirmedPaid)}</b>
                    </td>
                    <td>
                      <b>{money(r.pendingAmount)}</b>
                    </td>
                    <td>
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="wrap-cell">
                      {r.reasons.length ? r.reasons.join(" · ") : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredRecon.length && (
              <p className="empty-state">Selected filter ke liye koi monthly reconciliation record nahi hai.</p>
            )}
          </div>
        </section>
      )}

      {/* 2. Complete Trip History */}
      {(section === "all" || section === "trips") && (
        <section className="data-card">
          <div className="card-head-row">
            <div>
              <h3>
                <Bus size={17} />{" "}
                {routeHistoryState === "loading"
                  ? "Trip History Loading…"
                  : routeHistoryState === "error"
                    ? "Trip History Unavailable"
                    : `Complete Trip History (${filteredTrips.length.toLocaleString("en-IN")})`}
              </h3>
              <p className="muted-small">
                Vendor ke saare route/trip records source workbook aur import month ke saath.
              </p>
            </div>
            <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
              <button
                type="button"
                className="csv-btn"
                disabled={routeHistoryState !== "ready"}
                onClick={() => {
                  const rows = filteredTrips.map(t => ({
                    Date: t.trip_date,
                    "Trip ID": t.trip_id,
                    Vehicle: t.vehicle_registration || "",
                    Driver: t.driver_name || t.vendor_name || "",
                    Direction: t.trip_direction || "",
                    Office: t.office || "",
                    Landmark: t.landmark || "",
                    Zone: t.billing_zone || "",
                    Shift: t.shift || "",
                    "Cab Type": t.cab_type || "",
                    "Slab (₹)": Number(t.slab_rate || 0).toFixed(2),
                    "TDS (₹)": Number(t.tds_amount || 0).toFixed(2),
                    "Net (₹)": Math.max(0, Number(t.slab_rate||0) - Number(t.tds_amount||0)).toFixed(2),
                    "Source File": t.source_file || "",
                    "Month": t.month_key,
                  }));
                  downloadCsv(
                    `${profile.vendor.vendor_name}_trips.csv`,
                    Object.keys(rows[0] || {}),
                    rows.map((row) => Object.values(row))
                  );
                }}
              >
                <Download size={13} /> Export CSV
              </button>
              <div className="vendor-search">
                <Search size={14} />
                <input
                  value={tripQuery}
                  disabled={routeHistoryState !== "ready"}
                  onChange={(e) => {
                    setTripQuery(e.target.value);
                    setTripPage(1);
                  }}
                  placeholder="Search Trip ID, cab, route, landmark…"
                />
              </div>
            </div>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Trip ID</th>
                  <th>Vehicle</th>
                  <th>Route / Shift / Cab</th>
                  <th>Driver</th>
                  <th>Slab</th>
                  <th>Trip Amount (Net)</th>
                  <th>Source Workbook</th>
                  <th>Import Month</th>
                </tr>
              </thead>
              <tbody>
                {visibleTrips.map((t) => {
                  const slab = Number(t.slab_rate || 0);
                  const tds = Number(t.tds_amount || 0);
                  const tripNet = Math.max(0, slab - tds);
                  return (
                    <tr key={t.id}>
                      <td>{dateLabel(t.trip_date)}</td>
                      <td>
                        <b>{t.trip_id}</b>
                      </td>
                      <td>{t.vehicle_registration || "—"}</td>
                      <td className="wrap-cell">
                        {formatRouteLabel({
                          trip_direction: t.trip_direction,
                          office: t.office,
                          landmark: t.landmark,
                          billing_zone: t.billing_zone,
                          shift: t.shift,
                        })}
                        {t.cab_type ? ` (${t.cab_type})` : ""}
                      </td>
                      <td>{t.driver_name || t.vendor_name || "—"}</td>
                      <td>{money(slab)}</td>
                      <td>
                        <b>{money(tripNet)}</b>
                        {tds > 0 && <div className="muted-small">TDS: {money(tds)}</div>}
                      </td>
                      <td>{t.source_file || "—"}</td>
                      <td>{monthLabel(t.month_key)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!visibleTrips.length && (
              <p className="empty-state">
                {routeHistoryState === "loading"
                  ? "Route trip history load ho rahi hai…"
                  : routeHistoryState === "error"
                    ? "Route trip history load nahi ho payi. Error details page par dikhayi gayi hain."
                    : "Selected filter ke liye koi route trip nahi mila."}
              </p>
            )}
          </div>

          {tripPageCount > 1 && (
            <div className="pagination-row">
              <span className="muted-small">
                Page {safeTripPage} of {tripPageCount} ({filteredTrips.length.toLocaleString("en-IN")} trips)
              </span>
              <div className="pagination-btns">
                <button
                  type="button"
                  className="outline-btn btn-xs"
                  disabled={safeTripPage <= 1}
                  onClick={() => setTripPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="outline-btn btn-xs"
                  disabled={safeTripPage >= tripPageCount}
                  onClick={() => setTripPage((p) => Math.min(tripPageCount, p + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 3. Complete MIS Ledger */}
      {(section === "all" || section === "ledger") && (
        <section className="data-card">
          <div className="card-head-row">
            <div>
              <h3>
                <FileSpreadsheet size={17} /> Complete MIS Ledger ({filteredLedger.length.toLocaleString("en-IN")})
              </h3>
              <p className="muted-small">
                Is vendor se match hue saare MIS transactions, allocated month aur matching logic ke saath.
              </p>
            </div>
            <div className="ledger-filters">
              <select
                className="compact-filter-select"
                value={ledgerStatusFilter}
                onChange={(e) => {
                  setLedgerStatusFilter(e.target.value);
                  setLedgerPage(1);
                }}
              >
                <option value="all">All statuses</option>
                <option value="Matched">Matched</option>
                <option value="Admin Verified">Admin Verified</option>
                <option value="Allocation Review Required">Review Required</option>
              </select>
              <div className="vendor-search">
                <Search size={14} />
                <input
                  value={ledgerQuery}
                  onChange={(e) => {
                    setLedgerQuery(e.target.value);
                    setLedgerPage(1);
                  }}
                  placeholder="Search remarks, reference, description…"
                />
              </div>
            </div>
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Company</th>
                  <th>Vendor</th>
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
                {visibleLedger.map((m) => (
                  <tr key={m.tx.id}>
                    <td>
                      {dateLabel(m.tx.transaction_date)}
                      {m.tx.value_date && m.tx.value_date !== m.tx.transaction_date && (
                        <div className="muted-small">Val: {dateLabel(m.tx.value_date)}</div>
                      )}
                    </td>
                    <td>{profile.company.code}</td>
                    <td>
                      <b>{m.vendorName || profile.vendor.vendor_name}</b>
                      {m.tx.party_name && m.tx.party_name !== m.vendorName && (
                        <div className="muted-small">MIS Party: {m.tx.party_name}</div>
                      )}
                    </td>
                    <td>
                      <b>{money(Number(m.tx.amount))}</b>
                    </td>
                    <td>
                      <span className={`status-badge ${m.isAdvance ? "badge-advance" : "badge-pending"}`}>
                        {m.isAdvance ? "advance" : m.tx.transaction_type}
                      </span>
                    </td>
                    <td className="wrap-cell">{m.tx.description || "—"}</td>
                    <td className="wrap-cell">{m.tx.remarks || "—"}</td>
                    <td>{m.reference}</td>
                    <td>
                      {m.matchedMonth ? (
                        <b>{monthLabel(m.matchedMonth)}</b>
                      ) : (
                        <span className="muted-small">Review required</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={m.matchingStatus} />
                      <div className="muted-small">{m.matchReason}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visibleLedger.length && (
              <p className="empty-state">
                Is vendor ke liye koi matching MIS transaction nahi mili.
              </p>
            )}
          </div>

          {ledgerPageCount > 1 && (
            <div className="pagination-row">
              <span className="muted-small">
                Page {safeLedgerPage} of {ledgerPageCount} ({filteredLedger.length.toLocaleString("en-IN")} entries)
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
    </section>
  );
}

function Kpi({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "green" | "orange" | "blue";
}) {
  return (
    <div className={`transport-kpi ${tone ? `kpi-${tone}` : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
