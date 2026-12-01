"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  FileSpreadsheet,
  LayoutDashboard,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Settings,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { reconcileCompanyTransport } from "@/lib/transport/reconciliation";
import type {
  Company,
  ImportBatch,
  MisLedgerPreview,
  MisTransaction,
  MonthlyPayment,
  PaymentAllocationOverride,
  TransportPreview,
  Trip,
  TripDraft,
  Vendor,
} from "@/lib/transport/types";
import { keyName, monthLabel } from "@/lib/transport/utils";
import { CompanyDashboard } from "@/components/transport/CompanyDashboard";
import { SmartUploader } from "@/components/transport/SmartUploader";
import { VendorProfile } from "@/components/transport/VendorProfile";
import "./transport.css";

type CompanyPayload = {
  vendors: Vendor[];
  payments: MonthlyPayment[];
  trips: Trip[];
  batches: ImportBatch[];
  misTransactions: MisTransaction[];
  allocations: PaymentAllocationOverride[];
};

const PAGE_SIZE = 1000;
const PARALLEL_BATCH = 6;

async function fetchCompanyTable(
  table: string,
  columns: string,
  orderColumn: string,
  workspaceId: string,
  companyId: string
): Promise<any[]> {
  const collected: any[] = [];
  let page = 0;

  while (page < 100) {
    const promises = [];
    for (let p = 0; p < PARALLEL_BATCH; p++, page++) {
      const from = page * PAGE_SIZE;
      promises.push(
        Promise.race([
          supabase
            .from(table)
            .select(columns)
            .eq("workspace_id", workspaceId)
            .eq("company_id", companyId)
            .order(orderColumn, { ascending: false })
            .order("id", { ascending: true })
            .range(from, from + PAGE_SIZE - 1),
          new Promise<any>((_, reject) =>
            setTimeout(() => reject(new Error(`${table} request timed out`)), 20_000)
          ),
        ])
      );
    }

    const results = await Promise.all(promises);
    let shortPage = false;
    for (const res of results) {
      if (res.error) throw res.error;
      const rows = res.data || [];
      collected.push(...rows);
      if (rows.length < PAGE_SIZE) shortPage = true;
    }
    if (shortPage) break;
  }
  return collected;
}

export default function TransportPage() {
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<any>(null);
  const [workspace, setWorkspace] = useState("");
  const [role, setRole] = useState("staff");

  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);
  const [monthFilter, setMonthFilter] = useState("all");

  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [payments, setPayments] = useState<MonthlyPayment[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [misTransactions, setMisTransactions] = useState<MisTransaction[]>([]);
  const [allocations, setAllocations] = useState<PaymentAllocationOverride[]>([]);

  const [hasDriverColumn, setHasDriverColumn] = useState(false);
  const [canPersistOverrides, setCanPersistOverrides] = useState(false);
  const schemaProbedRef = useRef(false);
  const driverSupportedRef = useRef(false);
  const overridesSupportedRef = useRef(false);
  const companyCacheRef = useRef<Map<string, CompanyPayload>>(new Map());
  const activeCompanyLoadRef = useRef("");

  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [routeHistoryState, setRouteHistoryState] = useState<"loading" | "ready" | "error">("loading");
  const [loadElapsedMs, setLoadElapsedMs] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    void supabase.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) return;
        if (sessionError) setError(`Session restore nahi hui: ${sessionError.message}`);
        setSession(data.session);
        setAuthReady(true);
      })
      .catch((sessionError: unknown) => {
        if (!active) return;
        setError(
          sessionError instanceof Error
            ? `Session restore nahi hui: ${sessionError.message}`
            : "Session restore nahi hui. Internet connection check karke dobara try karein."
        );
        setAuthReady(true);
      });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setAuthReady(true);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const syncUrlParams = useCallback(
    (nextCompanyCode: string, nextVendorId: string | null, nextMonthKey = monthFilter) => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      if (nextCompanyCode) params.set("company", nextCompanyCode);
      else params.delete("company");
      if (nextVendorId) params.set("vendor", nextVendorId);
      else params.delete("vendor");
      if (nextMonthKey === "all") params.delete("month");
      else params.set("month", nextMonthKey);
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `/transport?${qs}` : "/transport");
    },
    [monthFilter]
  );

  // Step 1: Load workspace membership & companies list once per session
  useEffect(() => {
    if (!authReady) return;
    if (!session?.user?.id) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");

      try {
        const { data: member, error: me } = await supabase
          .from("workspace_members")
          .select("workspace_id,role")
          .eq("user_id", session.user.id)
          .maybeSingle();

        if (cancelled) return;
        if (me || !member) {
          setError(me?.message || "Workspace access nahi mila.");
          return;
        }

        setWorkspace(member.workspace_id);
        setRole(member.role);

        const { data: compRows, error: ce } = await supabase
          .from("companies")
          .select("id,name,code")
          .eq("workspace_id", member.workspace_id)
          .eq("is_active", true)
          .order("name");

        if (cancelled) return;
        if (ce) {
          setError(ce.message);
          return;
        }

        const loadedCompanies = (compRows || []) as Company[];
        setCompanies(loadedCompanies);

        if (loadedCompanies.length) {
          const urlParams = new URLSearchParams(window.location.search);
          const requestedCode = urlParams.get("company");
          const requestedVendor = urlParams.get("vendor");
          const requestedMonth = urlParams.get("month");
          const initialCompany =
            loadedCompanies.find(
              (x) => x.code.toUpperCase() === (requestedCode || "").toUpperCase()
            ) ||
            loadedCompanies.find((x) => x.code === "KNACK") ||
            loadedCompanies[0];
          setCompanyId((prev) => prev || initialCompany.id);
          if (requestedVendor) setSelectedVendorId(requestedVendor);
          if (requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth)) {
            setMonthFilter(requestedMonth);
          }
        }
      } catch (workspaceError: unknown) {
        if (!cancelled) {
          setError(
            workspaceError instanceof Error
              ? `Workspace data load nahi hui: ${workspaceError.message}`
              : "Workspace data load nahi hui. Connection check karke refresh karein."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, session?.user?.id]);

  // Step 2: Load ONLY the active company's data (with parallel paging & memory cache)
  const loadCompanyData = useCallback(
    async (targetCompanyId: string, forceRefresh = false) => {
      if (!workspace || !targetCompanyId) return;
      activeCompanyLoadRef.current = targetCompanyId;

      if (!forceRefresh) {
        const cached = companyCacheRef.current.get(targetCompanyId);
        if (cached) {
          setVendors(cached.vendors);
          setPayments(cached.payments);
          setTrips(cached.trips);
          setBatches(cached.batches);
          setMisTransactions(cached.misTransactions);
          setAllocations(cached.allocations);
          setError("");
          setRouteHistoryState("ready");
          setLoadElapsedMs(0);
          setLoading(false);
          return;
        }
      }

      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      setLoading(true);
      setRouteHistoryState("loading");
      setError("");
      setVendors([]);
      setPayments([]);
      setTrips([]);
      setBatches([]);
      setMisTransactions([]);
      setAllocations([]);

      try {
        if (!schemaProbedRef.current) {
          const [driverProbe, allocationProbe] = await Promise.all([
            supabase
              .from("transport_vendors")
              .select("driver_name")
              .limit(1),
            supabase
              .from("transport_payment_allocations")
              .select("id")
              .limit(1),
          ]);

          driverSupportedRef.current = !driverProbe.error;
          overridesSupportedRef.current = !allocationProbe.error;

          setHasDriverColumn(driverSupportedRef.current);
          setCanPersistOverrides(overridesSupportedRef.current);

          schemaProbedRef.current = true;
        }

        const vendorCols = driverSupportedRef.current
          ? "id,company_id,vendor_name,vendor_key,vehicle_registration,driver_name"
          : "id,company_id,vendor_name,vendor_key,vehicle_registration";

        const [vendorRows, paymentRows, batchRows, misRows, ovRows] =
          await Promise.all([
            fetchCompanyTable(
              "transport_vendors",
              vendorCols,
              "vendor_name",
              workspace,
              targetCompanyId
            ),
            fetchCompanyTable(
              "transport_vendor_monthly_payments",
              "*",
              "month_key",
              workspace,
              targetCompanyId
            ),
            fetchCompanyTable(
              "transport_import_batches",
              "*",
              "created_at",
              workspace,
              targetCompanyId
            ),
            fetchCompanyTable(
              "transactions",
              "id,company_id,transaction_date,value_date,party_name,description,amount,transaction_type,remarks,cheque_no,crdr,tax_id,month_label,location,source_company,source_sheet,source_hash",
              "transaction_date",
              workspace,
              targetCompanyId
            ),
            overridesSupportedRef.current
              ? fetchCompanyTable(
                  "transport_payment_allocations",
                  "id,company_id,transaction_id,vendor_id,month_key,allocation_status,notes",
                  "created_at",
                  workspace,
                  targetCompanyId
                )
              : Promise.resolve([]),
          ]);

        const payload: CompanyPayload = {
          vendors: vendorRows as Vendor[],
          payments: paymentRows as MonthlyPayment[],
          trips: [],
          batches: batchRows as ImportBatch[],
          misTransactions: misRows as MisTransaction[],
          allocations: ovRows as PaymentAllocationOverride[],
        };

        setVendors(payload.vendors);
        setPayments(payload.payments);
        setTrips(payload.trips);
        setBatches(payload.batches);
        setMisTransactions(payload.misTransactions);
        setAllocations(payload.allocations);

        const elapsed = Math.round(
          (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0
        );
        setLoadElapsedMs(elapsed);
        setLoading(false);

        // Route trips are the largest dataset. Render reconciliation and uploader immediately,
        // then enrich the dashboard with trip history in the background.
        void fetchCompanyTable(
          "transport_route_trips",
          "*",
          "trip_date",
          workspace,
          targetCompanyId
        ).then((tripRows) => {
          const enrichedPayload: CompanyPayload = {
            ...payload,
            trips: tripRows as Trip[],
          };
          companyCacheRef.current.set(targetCompanyId, enrichedPayload);
          if (activeCompanyLoadRef.current !== targetCompanyId) return;
          setTrips(enrichedPayload.trips);
          setRouteHistoryState("ready");
        }).catch((tripError: any) => {
          if (activeCompanyLoadRef.current === targetCompanyId) {
            setError(`Trip history load nahi hui: ${tripError?.message || "Unknown error"}`);
            setRouteHistoryState("error");
          }
        });
        return;
      } catch (e: any) {
        setRouteHistoryState("error");
        setError(
          `Transport tables load nahi hui. migration_v3_transport.sql check karein. ${e?.message || ""}`
        );
      }
      setLoading(false);
    },
    [workspace]
  );

  useEffect(() => {
    if (workspace && companyId) {
      void loadCompanyData(companyId, false);
    }
  }, [workspace, companyId, loadCompanyData]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === companyId) || null,
    [companies, companyId]
  );

  const changeMonthFilter = useCallback(
    (nextMonthKey: string) => {
      setMonthFilter(nextMonthKey);
      syncUrlParams(activeCompany?.code || "", selectedVendorId, nextMonthKey);
    },
    [activeCompany?.code, selectedVendorId, syncUrlParams]
  );

  const dashboard = useMemo(() => {
    if (!activeCompany) return null;
    return reconcileCompanyTransport({
      company: activeCompany,
      vendors,
      payments,
      trips,
      misTransactions,
      batches,
      allocationOverrides: allocations,
    });
  }, [activeCompany, vendors, payments, trips, misTransactions, batches, allocations]);

  const selectedVendorProfile = useMemo(() => {
    if (!dashboard || !selectedVendorId) return null;
    return dashboard.vendorProfiles.find((vp) => vp.vendor.id === selectedVendorId) || null;
  }, [dashboard, selectedVendorId]);

  const availableMonths = useMemo(() => {
    if (!dashboard) return [];
    return dashboard.monthlySummary.map((m) => m.monthKey);
  }, [dashboard]);

  async function handleImportTransport(preview: TransportPreview): Promise<string> {
    const targetCompany = preview.companyId;
    if (!targetCompany) throw new Error(`${preview.fileName}: company select nahi hui.`);

    if (preview.replaceExisting) {
      if (role !== "admin") {
        throw new Error(`${preview.fileName}: Replace mode sirf Admin ke liye allowed hai.`);
      }
      const { error: delTripsErr } = await supabase
        .from("transport_route_trips")
        .delete()
        .eq("workspace_id", workspace)
        .eq("company_id", targetCompany)
        .eq("month_key", preview.monthKey);
      if (delTripsErr) throw delTripsErr;

      const { error: delPayErr } = await supabase
        .from("transport_vendor_monthly_payments")
        .delete()
        .eq("workspace_id", workspace)
        .eq("company_id", targetCompany)
        .eq("month_key", preview.monthKey);
      if (delPayErr) throw delPayErr;
    }

    const { data: batch, error: be } = await supabase
      .from("transport_import_batches")
      .insert({
        workspace_id: workspace,
        company_id: targetCompany,
        file_name: preview.fileName,
        month_key: preview.monthKey,
        route_rows: preview.trips.length,
        payment_rows: preview.payments.length,
        status: "processing",
      })
      .select("id")
      .single();

    if (be || !batch) {
      throw new Error(`${preview.fileName}: import batch create nahi hua. ${be?.message || ""}`);
    }

    try {
      const vendorMeta = new Map<
        string,
        { vendor_name: string; vehicle_registration: string; driver_name: string | null }
      >();
      for (const p of preview.payments) {
        vendorMeta.set(p.vendor_key, {
          vendor_name: p.vendor_name,
          vehicle_registration: "",
          driver_name: null,
        });
      }
      for (const t of preview.trips) {
        const existing = vendorMeta.get(t.vendor_key);
        if (!existing) {
          vendorMeta.set(t.vendor_key, {
            vendor_name: t.vendor_name || "Unknown",
            vehicle_registration: t.vehicle_registration || "",
            driver_name: t.driver_name || null,
          });
        } else {
          if (!existing.vehicle_registration && t.vehicle_registration) {
            existing.vehicle_registration = t.vehicle_registration;
          }
          if (!existing.driver_name && t.driver_name) {
            existing.driver_name = t.driver_name;
          }
        }
      }

      const vendorRows = [...vendorMeta.entries()].map(([vendor_key, info]) => {
        const base: Record<string, unknown> = {
          workspace_id: workspace,
          company_id: targetCompany,
          vendor_name: info.vendor_name,
          vendor_key,
          vehicle_registration: info.vehicle_registration,
        };
        if (hasDriverColumn && info.driver_name) {
          base.driver_name = info.driver_name;
        }
        return base;
      });

      const { error: ve } = await supabase
        .from("transport_vendors")
        .upsert(vendorRows, {
          onConflict: "workspace_id,company_id,vendor_key",
          ignoreDuplicates: true,
        });
      if (ve) throw ve;

      const { data: allV, error: fe } = await supabase
        .from("transport_vendors")
        .select("id,vendor_key")
        .eq("workspace_id", workspace)
        .eq("company_id", targetCompany);
      if (fe) throw fe;

      const ids = new Map((allV || []).map((x: { id: string; vendor_key: string }) => [x.vendor_key, x.id]));

      const payRows = preview.payments
        .map((x) => ({
          workspace_id: workspace,
          company_id: targetCompany,
          vendor_id: ids.get(x.vendor_key),
          month_key: preview.monthKey,
          trip_count: x.trip_count,
          slab_amount: x.slab_amount,
          tds_amount: x.tds_amount,
          payable_after_tds: x.payable_after_tds,
          penalty_amount: x.penalty_amount,
          advance_amount: x.advance_amount,
          net_paid_amount: x.net_paid_amount,
          actual_paid_amount: x.actual_paid_amount,
          pending_amount: x.pending_amount,
          payment_status: x.payment_status,
          source_file: preview.fileName,
        }))
        .filter((x) => Boolean(x.vendor_id));

      const uniquePayRows = [
        ...new Map(payRows.map((x) => [`${x.vendor_id}|${x.month_key}`, x])).values(),
      ];

      const { data: payInserted, error: pe } = await supabase
        .from("transport_vendor_monthly_payments")
        .upsert(uniquePayRows, {
          onConflict: "workspace_id,company_id,vendor_id,month_key",
          ignoreDuplicates: true,
        })
        .select("id");
      if (pe) throw pe;

      let routeInserted = 0;
      const chunk = 250;
      const uniqueRouteMap = new Map<string, TripDraft>();
      for (const trip of preview.trips) {
        const k = `${trip.month_key}|${keyName(trip.trip_id)}`;
        if (!uniqueRouteMap.has(k)) uniqueRouteMap.set(k, trip);
      }
      const uniqueTrips = [...uniqueRouteMap.values()];

      for (let i = 0; i < uniqueTrips.length; i += chunk) {
        const rows = uniqueTrips.slice(i, i + chunk).map((x) => {
          const row: Record<string, unknown> = {
            workspace_id: workspace,
            company_id: targetCompany,
            vendor_id: ids.get(x.vendor_key) || null,
            month_key: preview.monthKey,
            trip_date: x.trip_date,
            trip_id: x.trip_id,
            office: x.office,
            trip_direction: x.trip_direction,
            shift: x.shift,
            cab_type: x.cab_type,
            landmark: x.landmark,
            billing_zone: x.billing_zone,
            slab_rate: x.slab_rate,
            tds_amount: x.tds_amount,
            vehicle_registration: x.vehicle_registration,
            vendor_name: x.vendor_name,
            planned_emp_count: x.planned_emp_count,
            travelled_emp_count: x.travelled_emp_count,
            source_file: preview.fileName,
            source_row: x.source_row,
          };
          if (hasDriverColumn && x.driver_name) {
            row.driver_name = x.driver_name;
          }
          return row;
        });

        const { data, error: re } = await supabase
          .from("transport_route_trips")
          .upsert(rows, {
            onConflict: "workspace_id,company_id,month_key,trip_id",
            ignoreDuplicates: true,
          })
          .select("id");
        if (re) throw re;
        routeInserted += data?.length || 0;
      }

      const paymentInserted = payInserted?.length || 0;
      const { error: ue } = await supabase
        .from("transport_import_batches")
        .update({
          routes_inserted: routeInserted,
          routes_duplicate: uniqueTrips.length - routeInserted,
          payments_inserted: paymentInserted,
          payments_duplicate: uniquePayRows.length - paymentInserted,
          status: "completed",
        })
        .eq("id", batch.id);
      if (ue) throw ue;

      companyCacheRef.current.delete(targetCompany);
      return `${preview.fileName}: ${routeInserted} new trips, ${
        uniqueTrips.length - routeInserted
      } duplicate trips skipped, ${paymentInserted} payment summaries`;
    } catch (e: any) {
      await supabase
        .from("transport_import_batches")
        .update({ status: "failed", error_message: e?.message || "Import failed" })
        .eq("id", batch.id);
      throw e;
    }
  }

  async function handleImportMisLedger(preview: MisLedgerPreview): Promise<string> {
    const unmapped = preview.sourceCompanies.filter((sc) => !preview.companyMapping[sc]);
    if (unmapped.length) {
      throw new Error(`${preview.fileName}: unmapped companies: ${unmapped.join(", ")}`);
    }

    const { data: batch, error: batchError } = await supabase
      .from("import_batches")
      .insert({
        workspace_id: workspace,
        file_name: preview.fileName,
        sheet_name: preview.detectedSheets.join(", "),
        row_count: preview.rows.length,
        status: "processing",
      })
      .select("id")
      .single();

    if (batchError || !batch) {
      throw new Error(`${preview.fileName}: import batch create nahi hua. ${batchError?.message || ""}`);
    }

    let inserted = 0;
    try {
      const chunkSize = 150;
      for (let i = 0; i < preview.rows.length; i += chunkSize) {
        const chunk = preview.rows.slice(i, i + chunkSize).map((r) => ({
          workspace_id: workspace,
          company_id: preview.companyMapping[r.source_company],
          transaction_date: r.transaction_date,
          value_date: r.value_date,
          description: r.description,
          cheque_no: r.cheque_no,
          crdr: r.crdr,
          amount: r.amount,
          remarks: r.remarks,
          source_company: r.source_company,
          party_name: r.party_name,
          tax_id: r.tax_id,
          month_label: r.month_label,
          location: r.location,
          source_sheet: r.source_sheet,
          source_row: r.sourceRow,
          source_hash: r.source_hash,
          transaction_type: r.transaction_type,
          import_batch_id: batch.id,
        }));
        const { data, error: insertError } = await supabase
          .from("transactions")
          .upsert(chunk, { onConflict: "workspace_id,source_hash", ignoreDuplicates: true })
          .select("id");
        if (insertError) throw insertError;
        inserted += data?.length || 0;
      }

      const duplicateCount = preview.rows.length - inserted;
      const { error: updateError } = await supabase
        .from("import_batches")
        .update({ inserted_count: inserted, duplicate_count: duplicateCount, status: "completed" })
        .eq("id", batch.id);
      if (updateError) throw updateError;

      // Clear cache for mapped companies
      for (const cid of Object.values(preview.companyMapping)) {
        companyCacheRef.current.delete(cid);
      }

      return `${preview.fileName}: ${inserted} new MIS rows, ${duplicateCount} duplicates skipped`;
    } catch (e: any) {
      await supabase
        .from("import_batches")
        .update({ inserted_count: inserted, status: "failed", error_message: e?.message || "Import failed" })
        .eq("id", batch.id);
      throw e;
    }
  }

  async function handleDeleteMonthData(monthKey: string, batchId?: string) {
    if (role !== "admin" || !activeCompany) return;
    setError("");
    setNotice("");
    try {
      const { error: e1 } = await supabase
        .from("transport_route_trips")
        .delete()
        .eq("workspace_id", workspace)
        .eq("company_id", activeCompany.id)
        .eq("month_key", monthKey);
      if (e1) throw e1;

      const { error: e2 } = await supabase
        .from("transport_vendor_monthly_payments")
        .delete()
        .eq("workspace_id", workspace)
        .eq("company_id", activeCompany.id)
        .eq("month_key", monthKey);
      if (e2) throw e2;

      if (batchId) {
        await supabase
          .from("transport_import_batches")
          .delete()
          .eq("workspace_id", workspace)
          .eq("id", batchId);
      }

      companyCacheRef.current.delete(activeCompany.id);
      setNotice(`${activeCompany.code} (${monthLabel(monthKey)}) ka transport data delete ho gaya. Ab corrected file upload kar sakte hain.`);
      await loadCompanyData(activeCompany.id, true);
    } catch (e: any) {
      setError(`Delete failed: ${e?.message || "Unknown error"}`);
    }
  }

  async function handleSaveAllocation(
    txId: string,
    vendorId: string | null,
    monthKey: string | null,
    status: "confirmed" | "ignored",
    notes: string
  ) {
    if (role !== "admin" || !activeCompany) return;
    setError("");

    const payload: PaymentAllocationOverride = {
      company_id: activeCompany.id,
      transaction_id: txId,
      vendor_id: vendorId,
      month_key: monthKey,
      allocation_status: status,
      notes,
    };

    if (canPersistOverrides) {
      const { error: saveErr } = await supabase
        .from("transport_payment_allocations")
        .upsert(
          {
            workspace_id: workspace,
            company_id: activeCompany.id,
            transaction_id: txId,
            vendor_id: vendorId,
            month_key: monthKey,
            allocation_status: status,
            notes,
            updated_by: session.user.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "workspace_id,transaction_id" }
        );
      if (saveErr) {
        setError(`Allocation save nahi hui: ${saveErr.message}`);
        return;
      }
      companyCacheRef.current.delete(activeCompany.id);
      setNotice("Allocation review database mein save ho gaya.");
      await loadCompanyData(activeCompany.id, true);
    } else {
      setAllocations((prev) => [
        ...prev.filter((x) => x.transaction_id !== txId),
        payload,
      ]);
      setNotice(
        "Allocation review current session mein apply hua. Permanent DB save ke liye supabase/migration_v4_transport_phase2.sql run karein."
      );
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    setError("");
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) {
        setError(`Sign out nahi ho paya: ${signOutError.message}`);
        return;
      }
      window.location.assign("/");
    } catch (signOutError: unknown) {
      setError(
        signOutError instanceof Error
          ? `Sign out nahi ho paya: ${signOutError.message}`
          : "Sign out nahi ho paya. Dobara try karein."
      );
    } finally {
      setSigningOut(false);
    }
  }

  if (!authReady) {
    return (
      <div className="transport-login">
        <div className="transport-card">
          <Loader2 className="spin" size={28} />
          <h1 style={{ marginTop: 14 }}>Loading workspaceâ€¦</h1>
          <p>Session verify ho raha hai.</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="transport-login">
        <div className="transport-card">
          <ShieldCheck size={34} />
          <h1>Private MIS login required</h1>
          <p>Is company/vendor page ko dekhne ke liye sign in karein. Login ke baad aap isi page par wapas aayenge.</p>
          {error && <p className="transport-auth-error" role="alert">{error}</p>}
          <a
            className="transport-auth-link"
            href="/"
            onClick={(event) => {
              event.preventDefault();
              const nextPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
              window.location.assign(`/?next=${encodeURIComponent(nextPath)}`);
            }}
          >
            <LogIn size={16} /> Sign in and return here
          </a>
        </div>
      </div>
    );
  }

  const sidebarLinks = [
    { href: "/?tab=overview", label: "Overview", icon: LayoutDashboard },
    { href: "/?tab=companies", label: "Companies", icon: Building2 },
    { href: "/?tab=transactions", label: "Transactions", icon: ArrowLeftRight },
    { href: "/?tab=ledger", label: "Party ledger", icon: Users },
    { href: "/?tab=imports", label: "Excel imports", icon: FileSpreadsheet },
    { href: "/?tab=reports", label: "Monthly reports", icon: CalendarDays },
  ];

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="app-brand">
          <div className="app-brandmark">M</div>
          <span className="app-brandname">PRIVATE MIS</span>
        </div>
        <div className="app-navlabel">WORKSPACE</div>
        {sidebarLinks.map((n) => {
          const Icon = n.icon;
          return (
            <a key={n.href} className="app-navitem" href={n.href}>
              <Icon size={17} />
              <span>{n.label}</span>
            </a>
          );
        })}
        <a className="app-navitem active" href="/transport">
          <FileSpreadsheet size={17} />
          <span>Vendor & Route MIS</span>
        </a>
        <div className="app-navlabel" style={{ marginTop: 18 }}>
          SYSTEM
        </div>
        <a className="app-navitem" href="/?tab=settings">
          <Settings size={17} />
          <span>Settings</span>
        </a>
        <div className="app-sidefoot">
          PRIVATE COMPANY DATA
          <br />
          Protected by Supabase RLS
          <br />
          <span style={{ color: "#7186ff" }}>â— Workspace connected</span>
        </div>
      </aside>

      <main className="transport-page">
        <header className="transport-header">
          <div>
            <span className="eyebrow">PRIVATE COMPANY MIS / TRANSPORT</span>
            <h1>Vendor Payment & Route MIS</h1>
            <p>
              Company-scoped fast loading Â· Vendor reconciliation Â· Complete trip & MIS ledger analysis
            </p>
          </div>
          <div className="header-right-actions">
            {loadElapsedMs !== null && !loading && (
              <span className="speed-chip" title="Company data fetch time">
                Loaded in {loadElapsedMs === 0 ? "cache (0ms)" : `${(loadElapsedMs / 1000).toFixed(2)}s`}
              </span>
            )}
            <span className="role-chip">{role.toUpperCase()}</span>
            <button
              type="button"
              className="outline-btn"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              title="Sign out"
              aria-label="Sign out"
            >
              {signingOut ? <Loader2 className="spin" size={15} /> : <LogOut size={15} />}
              <span className="sign-out-label">Sign out</span>
            </button>
          </div>
        </header>

        {error && (
          <div className="alert error-alert">
            <span>{error}</span>
            <button type="button" className="alert-close" onClick={() => setError("")}>
              <X size={14} />
            </button>
          </div>
        )}
        {notice && (
          <div className="alert success-alert">
            <CheckCircle2 size={17} /> <span>{notice}</span>
            <button type="button" className="alert-close" onClick={() => setNotice("")}>
              <X size={14} />
            </button>
          </div>
        )}

        {/* Company Quick Switcher & Month Filter */}
        <section className="transport-controls">
          <div className="transport-control-group">
            <span className="control-label">Company</span>
            <div className="company-pill-strip" aria-label="Company switcher">
              {companies.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`company-chip ${c.id === companyId ? "active" : ""}`}
                  onClick={() => {
                    if (c.id === companyId) return;
                    setCompanyId(c.id);
                    setSelectedVendorId(null);
                    setMonthFilter("all");
                    syncUrlParams(c.code, null, "all");
                  }}
                  aria-pressed={c.id === companyId}
                  title={c.name}
                >
                  {c.code}
                </button>
              ))}
            </div>
          </div>

          <div className="controls-right">
            {!selectedVendorProfile && (
              <div className="transport-control-group month-control-group">
                <span className="control-label">Reporting month</span>
                <div className="month-control-strip" aria-label="Month switcher">
                  <button
                    type="button"
                    className={`month-chip ${monthFilter === "all" ? "active" : ""}`}
                    onClick={() => changeMonthFilter("all")}
                    aria-pressed={monthFilter === "all"}
                  >
                    All months
                  </button>
                  {availableMonths.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`month-chip ${monthFilter === m ? "active" : ""}`}
                      onClick={() => changeMonthFilter(m)}
                      aria-pressed={monthFilter === m}
                    >
                      {monthLabel(m)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              className="outline-btn"
              onClick={() => companyId && void loadCompanyData(companyId, true)}
              disabled={loading || !companyId}
              title="Refresh selected company data"
            >
              <RefreshCw size={15} className={loading ? "spin" : ""} /> Refresh
            </button>
          </div>
        </section>

        {loading ? (
          <div className="loading-card">
            <Loader2 className="spin" size={20} />
            <div>
              <b>{activeCompany ? `${activeCompany.name} (${activeCompany.code})` : "Company"} data load ho raha haiâ€¦</b>
              <span>Sirf selected company ke records fetch kiye ja rahe hain.</span>
            </div>
          </div>
        ) : (
          <>
            {!selectedVendorProfile && (
              <SmartUploader
                companies={companies}
                activeCompanyId={companyId}
                vendors={vendors}
                trips={trips}
                payments={payments}
                misTransactions={misTransactions}
                isAdmin={role === "admin"}
                onImportTransport={handleImportTransport}
                onImportMisLedger={handleImportMisLedger}
                onComplete={async (n, err) => {
                  setNotice(n || "");
                  setError(err || "");
                  if (companyId) await loadCompanyData(companyId, true);
                }}
              />
            )}

            {dashboard && selectedVendorProfile ? (
              <VendorProfile
                profile={selectedVendorProfile}
                monthFilter={monthFilter}
                routeHistoryState={routeHistoryState}
                onMonthFilterChange={changeMonthFilter}
                isAdmin={role === "admin"}
                canPersistOverrides={canPersistOverrides}
                onSaveAllocation={handleSaveAllocation}
                onBack={() => {
                  setSelectedVendorId(null);
                  syncUrlParams(activeCompany?.code || "", null);
                }}
              />
            ) : dashboard ? (
              <CompanyDashboard
                dashboard={dashboard}
                monthFilter={monthFilter}
                routeHistoryState={routeHistoryState}
                onMonthFilterChange={changeMonthFilter}
                trips={trips}
                batches={batches}
                isAdmin={role === "admin"}
                canPersistOverrides={canPersistOverrides}
                onSelectVendor={(vid) => {
                  setSelectedVendorId(vid);
                  syncUrlParams(activeCompany?.code || "", vid);
                }}
                onSaveAllocation={handleSaveAllocation}
                onDeleteMonthData={handleDeleteMonthData}
              />
            ) : null}
          </>
        )}

        <footer className="transport-footer">
          <ShieldCheck size={15} /> Private workspace Â· Supabase Row Level Security Â· Company-scoped fast queries Â· Staff view/import; admin controls edits, month replace & allocation reviews.
        </footer>
      </main>
    </div>
  );
}


