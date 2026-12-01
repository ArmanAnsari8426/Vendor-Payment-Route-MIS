"use client";

import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, FileSpreadsheet, Loader2, Upload, X } from "lucide-react";
import type {
  Company,
  MisLedgerPreview,
  MisTransaction,
  MonthlyPayment,
  TransportPreview,
  Trip,
  Vendor,
  WorkbookPreview,
} from "@/lib/transport/types";
import { parseSmartWorkbook } from "@/lib/transport/excelParser";
import { keyName, keyReg, money, monthLabel } from "@/lib/transport/utils";

type Props = {
  companies: Company[];
  activeCompanyId: string;
  vendors: Vendor[];
  trips: Trip[];
  payments: MonthlyPayment[];
  misTransactions: MisTransaction[];
  isAdmin?: boolean;
  onImportTransport: (preview: TransportPreview) => Promise<string>;
  onImportMisLedger: (preview: MisLedgerPreview) => Promise<string>;
  onComplete: (notice: string, error?: string) => Promise<void>;
};

export function SmartUploader({
  companies,
  activeCompanyId,
  vendors,
  trips,
  payments,
  misTransactions,
  isAdmin = false,
  onImportTransport,
  onImportMisLedger,
  onComplete,
}: Props) {
  const [replaceMode, setReplaceMode] = useState<Record<number, boolean>>({});
  const [expanded, setExpanded] = useState(false);
  const [previews, setPreviews] = useState<WorkbookPreview[]>([]);
  const [fileIssues, setFileIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [parseNotice, setParseNotice] = useState("");
  const [parseError, setParseError] = useState("");

  async function handleFiles(files: File[]) {
    if (!files.length) return;
    setExpanded(true);
    setBusy(true);
    setParseError("");
    setParseNotice("");
    setPreviews([]);
    setFileIssues([]);

    const existingMisHashes = new Set(
      misTransactions.map((m) => m.source_hash).filter((h): h is string => Boolean(h))
    );
    // Track intra-batch trip keys so duplicates across multiple files in the same selection are also flagged
    const batchTripKeys = new Set<string>();
    const parsed: WorkbookPreview[] = [];
    const issues: string[] = [];

    for (const file of files) {
      try {
        const item = await parseSmartWorkbook(file, companies);
        if (item.kind === "transport") {
          const detected = companies.find(
            (c) => c.code.toUpperCase() === item.companyCode.toUpperCase()
          );
          const assigned = detected?.id || activeCompanyId;
          if (!item.companyCode) {
            item.warnings.push("Company filename/sheet se detect nahi hui; dropdown se verify karein.");
          } else if (!detected) {
            item.warnings.push(
              `Company code ${item.companyCode} detect hua, lekin workspace mein nahi mila. Sahi company select karein.`
            );
          }
          item.companyId = assigned;
          item.matchInfo = computeTransportMatchInfo(item, assigned, batchTripKeys);
        } else {
          const dupCount = item.rows.filter((r) => existingMisHashes.has(r.source_hash)).length;
          item.duplicateCount = dupCount;
        }
        parsed.push(item);
      } catch (e: any) {
        issues.push(`${file.name}: ${e?.message || "File parse nahi ho saki."}`);
      }
    }

    setPreviews(parsed);
    setFileIssues(issues);
    if (parsed.length) {
      setParseNotice(
        `${parsed.length} workbook(s) analyse ho gayi hain. Preview, company aur duplicates verify karne ke baad Approve & Import karein.`
      );
    } else {
      setParseError("Koi bhi workbook preview ke liye parse nahi ho saki. Neeche format details dekhein.");
    }
    setBusy(false);
  }

  function computeTransportMatchInfo(
    item: TransportPreview,
    targetCompanyId: string,
    batchTripKeys?: Set<string>
  ) {
    const oldVendors = vendors.filter((v) => v.company_id === targetCompanyId);
    const oldVendorKeys = new Set(oldVendors.map((v) => v.vendor_key));
    const incomingVendorKeys = [...new Set(item.payments.map((p) => p.vendor_key))];

    const oldCompanyTrips = trips.filter((t) => t.company_id === targetCompanyId);
    const oldMonthTrips = oldCompanyTrips.filter((t) => t.month_key === item.monthKey);
    const oldTripKeys = new Set(oldMonthTrips.map((t) => `${t.month_key}|${keyName(t.trip_id)}`));

    let duplicateTrips = 0;
    for (const t of item.trips) {
      const tk = `${t.month_key}|${keyName(t.trip_id)}`;
      if (oldTripKeys.has(tk) || batchTripKeys?.has(`${targetCompanyId}|${tk}`)) {
        duplicateTrips++;
      } else {
        batchTripKeys?.add(`${targetCompanyId}|${tk}`);
      }
    }

    const oldVendorByKey = new Map(oldVendors.map((v) => [v.vendor_key, v.id]));
    const oldPaymentSet = new Set(
      payments
        .filter((p) => p.company_id === targetCompanyId && p.month_key === item.monthKey)
        .map((p) => p.vendor_id)
    );
    const duplicatePayments = item.payments.filter((p) => {
      const vid = oldVendorByKey.get(p.vendor_key);
      return vid ? oldPaymentSet.has(vid) : false;
    }).length;

    const oldVehicles = new Set(
      oldCompanyTrips.map((t) => keyReg(t.vehicle_registration || "")).filter(Boolean)
    );
    const incomingVehicles = new Set(
      item.trips.map((t) => keyReg(t.vehicle_registration || "")).filter(Boolean)
    );

    return {
      matchedVendors: incomingVendorKeys.filter((k) => oldVendorKeys.has(k)).length,
      newVendors: incomingVendorKeys.filter((k) => !oldVendorKeys.has(k)).length,
      duplicateTrips,
      duplicatePayments,
      knownVehicles: [...incomingVehicles].filter((k) => oldVehicles.has(k)).length,
    };
  }

  function updateTransportCompany(index: number, newCompanyId: string) {
    setPreviews((old) =>
      old.map((p, i) => {
        if (i !== index || p.kind !== "transport") return p;
        return {
          ...p,
          companyId: newCompanyId,
          matchInfo: newCompanyId ? computeTransportMatchInfo(p, newCompanyId) : undefined,
        };
      })
    );
  }

  function updateTransportMonth(index: number, newMonth: string) {
    setPreviews((old) =>
      old.map((p, i) => {
        if (i !== index || p.kind !== "transport") return p;
        const updated: TransportPreview = {
          ...p,
          monthKey: newMonth,
          trips: p.trips.map((t) => ({ ...t, month_key: newMonth })),
        };
        updated.matchInfo = updated.companyId
          ? computeTransportMatchInfo(updated, updated.companyId)
          : undefined;
        return updated;
      })
    );
  }

  function updateMisMapping(index: number, sourceCompany: string, targetCompanyId: string) {
    setPreviews((old) =>
      old.map((p, i) => {
        if (i !== index || p.kind !== "mis_ledger") return p;
        return {
          ...p,
          companyMapping: { ...p.companyMapping, [sourceCompany]: targetCompanyId },
        };
      })
    );
  }

  function removePreview(index: number) {
    setPreviews((old) => old.filter((_, i) => i !== index));
  }

  const hasUnreadyPreview = previews.some((p) => {
    if (p.kind === "transport") return !p.companyId || !/^\d{4}-\d{2}$/.test(p.monthKey);
    return p.sourceCompanies.some((sc) => !p.companyMapping[sc]);
  });

  async function handleApproveAndImport() {
    if (!previews.length || hasUnreadyPreview) return;
    setBusy(true);
    setParseError("");
    const results: string[] = [];
    const failures: string[] = [];
    const remaining: WorkbookPreview[] = [];

    for (const item of previews) {
      try {
        if (item.kind === "transport") {
          results.push(await onImportTransport(item));
        } else {
          results.push(await onImportMisLedger(item));
        }
      } catch (e: any) {
        failures.push(`${item.fileName}: ${e?.message || "Import failed."}`);
        remaining.push(item);
      }
    }

    setPreviews(remaining);
    const noticeMsg = results.length ? `${results.length} file(s) import hui: ${results.join(" | ")}` : "";
    const errorMsg = failures.length ? `Kuch files import nahi hui: ${failures.join(" | ")}` : undefined;
    await onComplete(noticeMsg, errorMsg);
    setBusy(false);
  }

  return (
    <section className="upload-card">
      <div className="upload-heading">
        <div>
          <h2>
            <FileSpreadsheet size={19} /> Smart Multi-File Excel Uploader
          </h2>
          <p>
            Transport workbooks (Route List + Final Payment) ya MIS Ledger files (.xlsx) ek saath select karein. Auto-detect ke baad preview aur approve karein.
          </p>
        </div>
        <div className="upload-header-actions">
          <label className="file-pick">
            <Upload size={16} />
            {busy ? "Analysing…" : "Choose .xlsx files"}
            <input
              type="file"
              accept=".xlsx"
              multiple
              disabled={busy}
              onChange={(e) => {
                const fs = Array.from(e.target.files || []);
                if (fs.length) void handleFiles(fs);
                e.currentTarget.value = "";
              }}
            />
          </label>
          {(previews.length > 0 || fileIssues.length > 0) && (
            <button
              type="button"
              className="outline-btn"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              {expanded ? "Hide preview" : `Show preview (${previews.length})`}
            </button>
          )}
        </div>
      </div>

      {parseError && <div className="alert error-alert" style={{ marginTop: 12, marginBottom: 0 }}>{parseError}</div>}
      {parseNotice && !parseError && (
        <div className="alert success-alert" style={{ marginTop: 12, marginBottom: 0 }}>
          <CheckCircle2 size={16} /> {parseNotice}
        </div>
      )}

      {expanded && fileIssues.length > 0 && (
        <div className="warnings" style={{ marginTop: 12 }}>
          <b>Files needing format review:</b>
          <ul>
            {fileIssues.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>
      )}

      {expanded && previews.length > 0 && (
        <div className="preview-box">
          <div className="preview-top">
            <div>
              <b>{previews.length} workbook(s) ready for approval</b>
              <span>
                Transport & MIS sheets automatically detected · Duplicate rows automatically skip hongi
              </span>
            </div>
            <button
              type="button"
              className="primary-btn"
              onClick={() => void handleApproveAndImport()}
              disabled={busy || hasUnreadyPreview}
            >
              {busy ? <Loader2 className="spin" size={15} /> : <CheckCircle2 size={15} />}
              Approve & Import All
            </button>
          </div>

          {previews.map((item, index) => (
            <div className="file-preview" key={`${item.fileName}-${index}`}>
              <div className="file-preview-head">
                <div>
                  <div className="file-title-row">
                    <b>{item.fileName}</b>
                    <span className={`status-badge ${item.kind === "transport" ? "badge-advance" : "badge-paid"}`}>
                      {item.kind === "transport" ? "Transport Workbook" : "MIS Ledger Workbook"}
                    </span>
                  </div>
                  <span>
                    Month: {monthLabel(item.monthKey)} · Sheets: {item.detectedSheets.join(", ")}
                  </span>
                </div>

                <div className="preview-controls">
                  {item.kind === "transport" && (
                    <>
                      <label className="preview-company">
                        Company
                        <select
                          value={item.companyId}
                          onChange={(e) => updateTransportCompany(index, e.target.value)}
                        >
                          <option value="">Select company</option>
                          {companies.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.code})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="preview-company">
                        Month (YYYY-MM)
                        <input
                          type="month"
                          value={item.monthKey}
                          onChange={(e) => updateTransportMonth(index, e.target.value)}
                        />
                      </label>
                      {isAdmin && (
                        <label className="replace-toggle">
                          <input
                            type="checkbox"
                            checked={replaceMode[index] ?? false}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setReplaceMode(prev => ({ ...prev, [index]: checked }));
                              setPreviews(old => old.map((p, i) => {
                                if (i !== index || p.kind !== "transport") return p;
                                return { ...p, replaceExisting: checked };
                              }));
                            }}
                          />
                          <span>Replace existing month data</span>
                          {replaceMode[index] && (
                            <span className="replace-warning">⚠ Existing trips &amp; payments for this month will be deleted before import</span>
                          )}
                        </label>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    title="Remove file from queue"
                    onClick={() => removePreview(index)}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              {item.kind === "transport" ? (
                <>
                  {item.matchInfo && (
                    <p className="match-summary">
                      Matching & duplicates: <b>{item.matchInfo.matchedVendors}</b> existing vendors ·{" "}
                      <b>{item.matchInfo.newVendors}</b> new vendors ·{" "}
                      <b>{item.matchInfo.knownVehicles}</b> known vehicles ·{" "}
                      <b>{item.matchInfo.duplicateTrips}</b> duplicate trips skip honge ·{" "}
                      <b>{item.matchInfo.duplicatePayments}</b> existing vendor-month summaries skip hongi
                    </p>
                  )}
                  <div className="preview-metrics">
                    <div>
                      <span>Routes extracted</span>
                      <b>{item.trips.length.toLocaleString("en-IN")}</b>
                    </div>
                    <div>
                      <span>Vendors extracted</span>
                      <b>{item.payments.length.toLocaleString("en-IN")}</b>
                    </div>
                    <div>
                      <span>Slab billing</span>
                      <b>{money(item.payments.reduce((n, x) => n + x.slab_amount, 0))}</b>
                    </div>
                    <div>
                      <span>Payable after TDS</span>
                      <b>{money(item.payments.reduce((n, x) => n + x.payable_after_tds, 0))}</b>
                    </div>
                    <div>
                      <span>Advance</span>
                      <b>{money(item.payments.reduce((n, x) => n + x.advance_amount, 0))}</b>
                    </div>
                    <div>
                      <span>Source Net Paid</span>
                      <b>{money(item.payments.reduce((n, x) => n + x.net_paid_amount, 0))}</b>
                    </div>
                    <div>
                      <span>Excel Marked Paid</span>
                      <b>{money(item.payments.reduce((n, x) => n + x.actual_paid_amount, 0))}</b>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <p className="match-summary">
                    MIS Ledger: <b>{item.rows.length.toLocaleString("en-IN")}</b> valid rows ·{" "}
                    <b>{item.duplicateCount}</b> exact duplicate rows already in DB (will skip) ·{" "}
                    <b>{item.rows.length - item.duplicateCount}</b> net new rows
                  </p>
                  <div className="mapping-inline">
                    {item.sourceCompanies.map((sc) => (
                      <label key={sc} className="preview-company">
                        Excel CompanyHEAD: <b>{sc}</b>
                        <select
                          value={item.companyMapping[sc] || ""}
                          onChange={(e) => updateMisMapping(index, sc, e.target.value)}
                        >
                          <option value="">Select company</option>
                          {companies.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.code})
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </>
              )}

              {item.warnings.length > 0 && (
                <ul className="warnings">
                  {item.warnings.slice(0, 8).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                  {item.warnings.length > 8 && (
                    <li>…aur {item.warnings.length - 8} warnings hain</li>
                  )}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
