"use client";

import ExcelJS from "exceljs";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ArrowLeft, Bus, CalendarDays, CheckCircle2, FileSpreadsheet, Loader2, RefreshCw, Search, ShieldCheck, Upload, Wallet } from "lucide-react";
import "./transport.css";

type Company = { id: string; name: string; code: string };
type Vendor = { id: string; vendor_name: string; vendor_key: string };
type Payment = { id: string; company_id: string; vendor_id: string; month_key: string; trip_count: number; slab_amount: number; tds_amount: number; payable_after_tds: number; penalty_amount: number; advance_amount: number; net_paid_amount: number; actual_paid_amount: number; pending_amount: number; payment_status: string; source_file: string | null };
type Trip = { id: string; company_id: string; vendor_id: string | null; month_key: string; trip_date: string | null; trip_id: string; office: string | null; trip_direction: string | null; shift: string | null; cab_type: string | null; landmark: string | null; billing_zone: string | null; slab_rate: number | null; tds_amount: number | null; vehicle_registration: string | null; vendor_name: string | null; planned_emp_count: number | null; travelled_emp_count: number | null };
type PaymentDraft = { vendor_name: string; vendor_key: string; trip_count: number; slab_amount: number; tds_amount: number; payable_after_tds: number; penalty_amount: number; advance_amount: number; net_paid_amount: number; actual_paid_amount: number; pending_amount: number; payment_status: string };
type TripDraft = Omit<Trip, "id" | "vendor_id" | "company_id"> & { vendor_key: string; source_file?: string; source_row?: number };
type Preview = { monthKey: string; payments: PaymentDraft[]; trips: TripDraft[]; warnings: string[]; fileName: string };

const money = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Number(n || 0));
const norm = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
const keyName = (s: string) => norm(s).toLowerCase().replace(/[^a-z0-9]/g, "");
const keyReg = (s: string) => norm(s).toUpperCase().replace(/[^A-Z0-9]/g, "");
const val = (v: unknown): unknown => {
  if (v && typeof v === "object" && "result" in (v as any)) return (v as any).result;
  if (v && typeof v === "object" && "text" in (v as any)) return (v as any).text;
  if (v && typeof v === "object" && "richText" in (v as any)) return (v as any).richText.map((x: any) => x.text).join("");
  return v;
};
const str = (v: unknown) => norm(val(v));
function num(v: unknown): number { if (typeof val(v) === "number") return Number(val(v)); const n = Number(str(v).replace(/[₹,\s]/g, "").replace(/[()]/g, "")); return Number.isFinite(n) ? n : 0; }
function timeText(v: unknown): string | null {
  const x = val(v);
  if (x instanceof Date && !Number.isNaN(x.getTime())) return `${String(x.getHours()).padStart(2,"0")}:${String(x.getMinutes()).padStart(2,"0")}`;
  if (typeof x === "number" && x >= 0 && x < 1) { const mins=Math.round(x*1440); return `${String(Math.floor(mins/60)%24).padStart(2,"0")}:${String(mins%60).padStart(2,"0")}`; }
  return str(x) || null;
}
function dateISO(v: unknown): string | null {
  const x = val(v);
  if (x instanceof Date && !Number.isNaN(x.getTime())) return x.toISOString().slice(0, 10);
  if (typeof x === "number" && x > 20000) return new Date(Date.UTC(1899, 11, 30) + x * 86400000).toISOString().slice(0, 10);
  const s = str(x); if (!s) return null;
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2,"0")}-${m[3].padStart(2,"0")}`;
  const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}
function monthKeyFrom(v: unknown, fallback?: string): string {
  const s = str(v).replace(/^month\s+of\s+/i, "");
  const m = s.match(/([A-Za-z]{3,9})[- /](\d{2,4})/);
  if (m) { const months = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"]; const i = months.indexOf(m[1].slice(0,3).toLowerCase()); if (i >= 0) return `${Number(m[2]) < 100 ? 2000 + Number(m[2]) : Number(m[2])}-${String(i+1).padStart(2,"0")}`; }
  const d = dateISO(v); if (d) return d.slice(0,7);
  return fallback || "";
}
const monthLabel = (k: string) => { const [y,m] = k.split("-").map(Number); return Number.isFinite(y+m) ? new Date(y,m-1,1).toLocaleDateString("en-IN",{month:"short",year:"numeric"}) : k; };

async function parseTransportWorkbook(file: File): Promise<Preview> {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
  const paySheet = wb.getWorksheet("Final Payment");
  const routeSheet = wb.getWorksheet("Route List");
  if (!paySheet || !routeSheet) throw new Error("Workbook mein 'Final Payment' aur 'Route List' dono sheets honi chahiye.");
  let headerRow = 0; let monthKey = "";
  for (let r=1; r<=Math.min(paySheet.rowCount,8); r++) {
    const cells = paySheet.getRow(r).values as unknown[];
    if (cells.some(v => str(v).toLowerCase() === "vendor name")) headerRow = r;
    if (cells.some(v => /month\s+of/i.test(str(v)))) monthKey = monthKeyFrom(cells.find(v => /month\s+of/i.test(str(v))));
  }
  if (!headerRow) throw new Error("Final Payment sheet mein Vendor Name header nahi mila.");
  const ph: Record<string,number> = {}; paySheet.getRow(headerRow).eachCell((c,i)=>{ph[str(c.value).toLowerCase()] = i;});
  const pc = (s:string) => ph[s.toLowerCase()] || 0;
  const required = ["vendor name","row labels","count of trip id","sum of slab rate","sum of tds-1.5%","sum of payable after - tds","uber penelty","advance","net paid"];
  const missing = required.filter(x=>!pc(x)); if (missing.length) throw new Error(`Final Payment sheet ke columns missing: ${missing.join(", ")}`);
  const paymentMap = new Map<string, PaymentDraft>(); const registrationVendorMap = new Map<string,{vendor_key:string;vendor_name:string}>(); const warnings: string[] = [];
  for (let r=headerRow+1;r<=paySheet.rowCount;r++) {
    const row=paySheet.getRow(r); const name=str(row.getCell(pc("vendor name")).value); const reg=str(row.getCell(pc("row labels")).value); const trips=num(row.getCell(pc("count of trip id")).value);
    if (!name || !reg || trips<=0) continue;
    const k=keyName(name); const existing=paymentMap.get(k);
    registrationVendorMap.set(keyReg(reg),{vendor_key:k,vendor_name:name});
    const status= str(row.getCell(10).value) || "Unconfirmed";
    const item: PaymentDraft = { vendor_name:name, vendor_key:k, trip_count:trips, slab_amount:num(row.getCell(pc("sum of slab rate")).value), tds_amount:num(row.getCell(pc("sum of tds-1.5%")).value), payable_after_tds:num(row.getCell(pc("sum of payable after - tds")).value), penalty_amount:num(row.getCell(pc("uber penelty")).value), advance_amount:num(row.getCell(pc("advance")).value), net_paid_amount:num(row.getCell(pc("net paid")).value), actual_paid_amount:status.toLowerCase()==="paid"?num(row.getCell(pc("net paid")).value):0, pending_amount:status.toLowerCase()==="paid"?0:num(row.getCell(pc("net paid")).value), payment_status:status||"Unconfirmed" };
    if (existing) { existing.trip_count+=item.trip_count; existing.slab_amount+=item.slab_amount; existing.tds_amount+=item.tds_amount; existing.payable_after_tds+=item.payable_after_tds; existing.penalty_amount+=item.penalty_amount; existing.advance_amount+=item.advance_amount; existing.net_paid_amount+=item.net_paid_amount; existing.actual_paid_amount+=item.actual_paid_amount; existing.pending_amount+=item.pending_amount; if(existing.payment_status!==item.payment_status) existing.payment_status="Mixed / Review"; }
    else paymentMap.set(k,item);
  }
  if (!paymentMap.size) throw new Error("Final Payment sheet se vendor payment rows nahi milin. Header aur data format check karein.");
  if (!monthKey) warnings.push("Month label read nahi hua; Route List ki dates se month identify karne ki koshish hogi.");
  const rh: Record<string,number>={}; routeSheet.getRow(1).eachCell((c,i)=>{rh[str(c.value).toLowerCase()]=i;});
  const rc=(s:string)=>rh[s.toLowerCase()]||0;
  const routeRequired=["trip date","trip id","trip direction","cab type","slab rate","cab registration","vendor name"];
  const routeMissing=routeRequired.filter(x=>!rc(x)); if(routeMissing.length) throw new Error(`Route List sheet ke columns missing: ${routeMissing.join(", ")}`);
  const trips: TripDraft[]=[];
  for(let r=2;r<=routeSheet.rowCount;r++){
    const row=routeSheet.getRow(r); const tripId=str(row.getCell(rc("trip id")).value); const name=str(row.getCell(rc("vendor name")).value); const date=dateISO(row.getCell(rc("trip date")).value);
    if(!tripId&&!name&&!date) continue;
    if(!tripId||!name||!date){warnings.push(`Route List row ${r}: Trip ID, vendor ya date missing; skip ki gayi.`);continue;}
    const mk=monthKey||date.slice(0,7); if(!monthKey) monthKey=mk;
    const registration=rc("cab registration")?str(row.getCell(rc("cab registration")).value):"";
    const linkedVendor=registrationVendorMap.get(keyReg(registration));
    if(!linkedVendor) warnings.push(`Route List row ${r}: vehicle ${registration||"(missing registration)"} Final Payment vendor se match nahi hua; Route List ka naam use hoga.`);
    trips.push({vendor_key:linkedVendor?.vendor_key||keyName(name),month_key:mk,trip_date:date,trip_id:tripId,office:rc("office")?str(row.getCell(rc("office")).value)||null:null,trip_direction:rc("trip direction")?str(row.getCell(rc("trip direction")).value)||null:null,shift:rc("shift")?timeText(row.getCell(rc("shift")).value):null,cab_type:rc("cab type")?str(row.getCell(rc("cab type")).value)||null:null,landmark:rc("landmark")?str(row.getCell(rc("landmark")).value)||null:null,billing_zone:rc("billing zone")?str(row.getCell(rc("billing zone")).value)||null:null,slab_rate:num(row.getCell(rc("slab rate")).value),tds_amount:rc("tds-1.5%")?num(row.getCell(rc("tds-1.5%")).value):0,vehicle_registration:registration||null,vendor_name:linkedVendor?.vendor_name||name,planned_emp_count:rc("planned emp count")?Math.round(num(row.getCell(rc("planned emp count")).value)):null,travelled_emp_count:rc("travelled emp count")?Math.round(num(row.getCell(rc("travelled emp count")).value)):null,source_file:file.name,source_row:r});
  }
  if(!trips.length) throw new Error("Route List sheet se koi valid trip row nahi mili.");
  if(!monthKey) monthKey=trips[0].month_key;
  // Force one workbook month across both sheets, while warning on mixed route months.
  const routeMonths=[...new Set(trips.map(t=>t.trip_date?.slice(0,7)).filter(Boolean))];
  if(routeMonths.some(m=>m!==monthKey)) warnings.push(`Workbook month ${monthKey} hai, lekin Route List mein multiple dates/months mile: ${routeMonths.join(", ")}. Import se pehle check karein.`);
  // Supabase/Postgres ON CONFLICT cannot process the same unique key twice
  // inside one INSERT statement. Deduplicate Route List by the exact database
  // key (workspace + company + month + Trip ID) before showing/saving preview.
  const uniqueTrips = new Map<string, TripDraft>();
  let duplicateTripRows = 0;
  for (const trip of trips) {
    const uniqueKey = `${trip.month_key}|${norm(trip.trip_id)}`;
    if (!uniqueTrips.has(uniqueKey)) uniqueTrips.set(uniqueKey, trip);
    else {
      duplicateTripRows++;
      const first = uniqueTrips.get(uniqueKey)!;
      const sameCore = first.vendor_key === trip.vendor_key &&
        keyReg(first.vehicle_registration || "") === keyReg(trip.vehicle_registration || "") &&
        Number(first.slab_rate || 0) === Number(trip.slab_rate || 0);
      if (!sameCore) warnings.push(`Duplicate Trip ID ${trip.trip_id} has conflicting vendor/vehicle/rate details. First row retained; please verify source workbook.`);
    }
  }
  const dedupedTrips = [...uniqueTrips.values()];
  if (duplicateTripRows) warnings.push(`${duplicateTripRows} duplicate Route List rows (same month + Trip ID) were detected and excluded from the database insert.`);
  const paymentTripTotal=[...paymentMap.values()].reduce((s,p)=>s+p.trip_count,0);
  const paymentSlabTotal=[...paymentMap.values()].reduce((s,p)=>s+p.slab_amount,0);
  const routeSlabTotal=dedupedTrips.reduce((s,t)=>s+Number(t.slab_rate||0),0);
  if(paymentTripTotal!==dedupedTrips.length) warnings.push(`Final Payment trip count (${paymentTripTotal}) aur unique Route List Trip IDs (${dedupedTrips.length}) match nahi karte.`);
  if(Math.abs(paymentSlabTotal-routeSlabTotal)>0.01) warnings.push(`Final Payment slab total (${money(paymentSlabTotal)}) aur unique Route List slab total (${money(routeSlabTotal)}) match nahi karte.`);
  return {monthKey,payments:[...paymentMap.values()],trips:dedupedTrips,warnings,fileName:file.name};
}

export default function TransportPage(){
  const [session,setSession]=useState<any>(null); const [workspace,setWorkspace]=useState(""); const [role,setRole]=useState("staff");
  const [companies,setCompanies]=useState<Company[]>([]); const [companyId,setCompanyId]=useState("");
  const [vendors,setVendors]=useState<Vendor[]>([]); const [payments,setPayments]=useState<Payment[]>([]); const [trips,setTrips]=useState<Trip[]>([]); const [batches,setBatches]=useState<any[]>([]);
  const [previews,setPreviews]=useState<Preview[]>([]); const [selectedVendor,setSelectedVendor]=useState<string|null>(null); const [monthFilter,setMonthFilter]=useState("all"); const [search,setSearch]=useState("");
  const [busy,setBusy]=useState(false); const [loading,setLoading]=useState(true); const [error,setError]=useState(""); const [notice,setNotice]=useState("");
  useEffect(()=>{supabase.auth.getSession().then(({data})=>setSession(data.session));const {data:{subscription}}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s));return()=>subscription.unsubscribe();},[]);
  const load=useCallback(async()=>{if(!session?.user?.id)return;setLoading(true);setError("");
    const {data:m,error:me}=await supabase.from("workspace_members").select("workspace_id,role").eq("user_id",session.user.id).maybeSingle();if(me||!m){setError(me?.message||"Workspace access nahi mila.");setLoading(false);return;}
    setWorkspace(m.workspace_id);setRole(m.role);
    const {data:c,error:ce}=await supabase.from("companies").select("id,name,code").eq("workspace_id",m.workspace_id).eq("is_active",true).order("name");if(ce){setError(ce.message);setLoading(false);return;}setCompanies((c||[]) as Company[]);if(!companyId&&c?.length){const requestedCode=new URLSearchParams(window.location.search).get("company");setCompanyId(c.find(x=>x.code===requestedCode)?.id||c.find(x=>x.code==="KNACK")?.id||c[0].id);}
    const fetchAll = async (table: string, columns: string, orderColumn: string) => {
      const collected: any[] = []; let from = 0; const size = 1000;
      while (true) {
        const { data, error } = await supabase.from(table).select(columns).eq("workspace_id", m.workspace_id).order(orderColumn, { ascending: false }).range(from, from + size - 1);
        if (error) throw error; collected.push(...(data || [])); if (!data || data.length < size) break; from += size;
      }
      return collected;
    };
    try {
      const [v,p,t,b] = await Promise.all([
        fetchAll("transport_vendors", "id,vendor_name,vendor_key", "vendor_name"),
        fetchAll("transport_vendor_monthly_payments", "*", "month_key"),
        fetchAll("transport_route_trips", "*", "trip_date"),
        supabase.from("transport_import_batches").select("*").eq("workspace_id",m.workspace_id).order("created_at",{ascending:false}).limit(20)
      ]);
      if (b.error) throw b.error;
      setVendors(v as Vendor[]);setPayments(p as Payment[]);setTrips(t as Trip[]);setBatches(b.data||[]);
    } catch (e:any) { setError(`Transport tables load nahi hui. migration_v3_transport.sql check karein. ${e?.message||""}`); }
    setLoading(false);
  },[session,companyId]);
  useEffect(()=>{if(session)void load();},[session,load]);
  const company=companies.find(c=>c.id===companyId);
  const companyVendors=useMemo(()=>vendors.filter(v=>payments.some(p=>p.vendor_id===v.id&&p.company_id===companyId)||trips.some(t=>t.vendor_id===v.id&&t.company_id===companyId)),[vendors,payments,trips,companyId]);
  const companyPayments=payments.filter(p=>p.company_id===companyId&&(monthFilter==="all"||p.month_key===monthFilter));
  const companyTrips=trips.filter(t=>t.company_id===companyId&&(monthFilter==="all"||t.month_key===monthFilter));
  const visibleVendors=companyVendors.filter(v=>{const q=search.toLowerCase();return !q||v.vendor_name.toLowerCase().includes(q);}).sort((a,b)=>a.vendor_name.localeCompare(b.vendor_name));
  const totals=companyPayments.reduce((a,p)=>({trips:a.trips+Number(p.trip_count),slab:a.slab+Number(p.slab_amount),tds:a.tds+Number(p.tds_amount),payable:a.payable+Number(p.payable_after_tds),advance:a.advance+Number(p.advance_amount),penalty:a.penalty+Number(p.penalty_amount),net:a.net+Number(p.net_paid_amount),paid:a.paid+Number(p.actual_paid_amount),pending:a.pending+Number(p.pending_amount)}),{trips:0,slab:0,tds:0,payable:0,advance:0,penalty:0,net:0,paid:0,pending:0});
  const months=[...new Set(payments.filter(p=>p.company_id===companyId).map(p=>p.month_key))].sort().reverse();
  const vendor=vendors.find(v=>v.id===selectedVendor); const vendorPayments=payments.filter(p=>p.company_id===companyId&&p.vendor_id===selectedVendor).sort((a,b)=>b.month_key.localeCompare(a.month_key)); const vendorTrips=trips.filter(t=>t.company_id===companyId&&t.vendor_id===selectedVendor&&(monthFilter==="all"||t.month_key===monthFilter)).sort((a,b)=>(b.trip_date||"").localeCompare(a.trip_date||""));

  async function onFiles(files: File[]) {
    if (!files.length) return;
    setBusy(true); setError(""); setNotice(""); setPreviews([]);
    try {
      const parsed: Preview[] = [];
      const failures: string[] = [];
      for (const file of files) {
        try {
          const item = await parseTransportWorkbook(file);
          if (workspace && companyId) {
            const { count, error: ce } = await supabase.from("transport_route_trips")
              .select("id", { count: "exact", head: true })
              .eq("workspace_id", workspace).eq("company_id", companyId).eq("month_key", item.monthKey);
            if (!ce && count && count > 0) item.warnings.unshift(`Is company ke ${item.monthKey} month mein pehle se ${count} route records hain. Duplicate Trip IDs skip honge; purane records update nahi honge.`);
          }
          parsed.push(item);
        } catch (e: any) {
          failures.push(`${file.name}: ${e?.message || "Excel parse nahi hui"}`);
        }
      }
      const seenMonths = new Set<string>();
      for (const item of parsed) {
        if (seenMonths.has(item.monthKey)) item.warnings.unshift(`Warning: is batch mein ${item.monthKey} month ki ek se zyada files hain. Same company/month payment summaries duplicate conflict ki wajah se sirf pehli file se save hongi.`);
        seenMonths.add(item.monthKey);
      }
      setPreviews(parsed);
      if (failures.length) setError(`Kuch files preview nahi ho sakin:\n${failures.join("\n")}`);
      setNotice(`${parsed.length} file(s) ka preview ready hai. ${parsed.reduce((n,x)=>n+x.payments.length,0)} vendor summaries aur ${parsed.reduce((n,x)=>n+x.trips.length,0).toLocaleString("en-IN")} route rows. ${failures.length} file(s) fail hui.`);
    } finally { setBusy(false); }
  }

  async function importPreviews() {
    if (!previews.length || !workspace || !companyId) return;
    setBusy(true); setError(""); setNotice("");
    let totalRoutes = 0, totalRouteDuplicates = 0, totalPayments = 0, completed = 0;
    try {
      for (const preview of previews) {
        const { data: batch, error: be } = await supabase.from("transport_import_batches").insert({
          workspace_id: workspace, company_id: companyId, file_name: preview.fileName, month_key: preview.monthKey,
          route_rows: preview.trips.length, payment_rows: preview.payments.length, status: "processing"
        }).select("id").single();
        if (be || !batch) throw new Error(`${preview.fileName}: batch create nahi hua. ${be?.message || ""}`);
        try {
          const vendorNames = new Map<string,string>();
          preview.payments.forEach(x => vendorNames.set(x.vendor_key, x.vendor_name));
          preview.trips.forEach(x => vendorNames.set(x.vendor_key, x.vendor_name || "Unknown"));
          const vendorRows: Array<{workspace_id:string;company_id:string;vendor_name:string;vendor_key:string}> = [...vendorNames.entries()].map(([vendor_key,vendor_name]) => ({workspace_id:workspace,company_id:companyId,vendor_name,vendor_key}));
          const uniqueVendors = [...new Map(vendorRows.map(x => [x.vendor_key,x])).values()];
          const { error: ve } = await supabase.from("transport_vendors").upsert(uniqueVendors, { onConflict: "workspace_id,company_id,vendor_key", ignoreDuplicates: true });
          if (ve) throw ve;
          const { data: allV, error: fe } = await supabase.from("transport_vendors").select("id,vendor_key").eq("workspace_id",workspace).eq("company_id",companyId);
          if (fe) throw fe;
          const ids = new Map((allV || []).map((x:any) => [x.vendor_key,x.id]));
          const payRows = preview.payments.map(x => ({workspace_id:workspace,company_id:companyId,vendor_id:ids.get(x.vendor_key),month_key:preview.monthKey,trip_count:x.trip_count,slab_amount:x.slab_amount,tds_amount:x.tds_amount,payable_after_tds:x.payable_after_tds,penalty_amount:x.penalty_amount,advance_amount:x.advance_amount,net_paid_amount:x.net_paid_amount,actual_paid_amount:x.actual_paid_amount,pending_amount:x.pending_amount,payment_status:x.payment_status,source_file:preview.fileName})).filter(x=>x.vendor_id);
          const uniquePayRows = [...new Map(payRows.map(x=>[`${x.vendor_id}|${x.month_key}`,x])).values()];
          const { data: payInserted, error: pe } = await supabase.from("transport_vendor_monthly_payments").upsert(uniquePayRows,{onConflict:"workspace_id,company_id,vendor_id,month_key",ignoreDuplicates:true}).select("id");
          if (pe) throw pe;
          const uniqueRouteMap = new Map<string,TripDraft>();
          for (const trip of preview.trips) { const k=`${trip.month_key}|${norm(trip.trip_id)}`; if(!uniqueRouteMap.has(k)) uniqueRouteMap.set(k,trip); }
          const uniqueTrips = [...uniqueRouteMap.values()]; let routeInserted = 0;
          for (let i=0;i<uniqueTrips.length;i+=250) {
            const rows=uniqueTrips.slice(i,i+250).map(x=>({workspace_id:workspace,company_id:companyId,vendor_id:ids.get(x.vendor_key)||null,month_key:preview.monthKey,trip_date:x.trip_date,trip_id:x.trip_id,office:x.office,trip_direction:x.trip_direction,shift:x.shift,cab_type:x.cab_type,landmark:x.landmark,billing_zone:x.billing_zone,slab_rate:x.slab_rate,tds_amount:x.tds_amount,vehicle_registration:x.vehicle_registration,vendor_name:x.vendor_name,planned_emp_count:x.planned_emp_count,travelled_emp_count:x.travelled_emp_count,source_file:preview.fileName,source_row:x.source_row}));
            const {data,error:re}=await supabase.from("transport_route_trips").upsert(rows,{onConflict:"workspace_id,company_id,month_key,trip_id",ignoreDuplicates:true}).select("id");
            if(re) throw re; routeInserted += data?.length || 0;
          }
          const paymentInserted = payInserted?.length || 0;
          const {error:ue}=await supabase.from("transport_import_batches").update({routes_inserted:routeInserted,routes_duplicate:uniqueTrips.length-routeInserted,payments_inserted:paymentInserted,payments_duplicate:uniquePayRows.length-paymentInserted,status:"completed"}).eq("id",batch.id);
          if(ue) throw ue;
          totalRoutes += routeInserted; totalRouteDuplicates += uniqueTrips.length-routeInserted; totalPayments += paymentInserted; completed++;
        } catch (e:any) {
          await supabase.from("transport_import_batches").update({status:"failed",error_message:e?.message||"Import failed"}).eq("id",batch.id);
          throw new Error(`${preview.fileName} (${preview.monthKey}) import ruk gaya: ${e?.message||"Unknown error"}`);
        }
      }
      setNotice(`${completed} file(s) import complete: ${totalRoutes} naye trips, ${totalRouteDuplicates} duplicate trips skip, ${totalPayments} payment summaries save hui.`);
      setPreviews([]); await load();
    } catch (e:any) {
      setError(`Batch import poora nahi hua. ${completed} file(s) complete ho chuki hain. ${e?.message||"Unknown error"}`);
      await load();
    } finally { setBusy(false); }
  }

  if(!session)return <div className="transport-login"><div className="transport-card"><ShieldCheck size={34}/><h1>Private MIS login required</h1><p>Transport MIS dekhne ke liye pehle main MIS mein sign in karein.</p><a href="/">Back to MIS login</a></div></div>;
  return <div className="transport-page"><header className="transport-header"><a className="backlink" href="/"><ArrowLeft size={16}/> Main MIS</a><div><span className="eyebrow">PRIVATE COMPANY MIS / TRANSPORT</span><h1>Vendor Payment & Route MIS</h1><p>Monthly upload · Vendor ledger · Complete route history</p></div><span className="role-chip">{role.toUpperCase()}</span></header>
    {error&&<div className="alert error-alert">{error}</div>}{notice&&<div className="alert success-alert"><CheckCircle2 size={17}/>{notice}</div>}
    <section className="transport-controls"><label>Company<select value={companyId} onChange={e=>{setCompanyId(e.target.value);setSelectedVendor(null);setMonthFilter("all");setPreviews([]);}}>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Month<select value={monthFilter} onChange={e=>setMonthFilter(e.target.value)}><option value="all">All months</option>{months.map(m=><option key={m} value={m}>{monthLabel(m)}</option>)}</select></label><button className="outline-btn" onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/> Refresh</button></section>
    {loading?<div className="loading"><Loader2 className="spin"/> Loading vendor and route records…</div>:<>
      <section className="transport-kpis"><Kpi label="Vendor count" value={String(companyVendors.length)}/><Kpi label="Route trips" value={totals.trips.toLocaleString("en-IN")}/><Kpi label="Slab billing" value={money(totals.slab)}/><Kpi label="Payable after TDS" value={money(totals.payable)}/><Kpi label="Advance" value={money(totals.advance)}/><Kpi label="Penalty" value={money(totals.penalty)}/><Kpi label="Net paid column" value={money(totals.net)}/><Kpi label="Marked paid" value={money(totals.paid)}/><Kpi label="Pending / unconfirmed" value={money(totals.pending)}/></section>
      <section className="upload-card"><div className="upload-heading"><div><h2><FileSpreadsheet size={20}/> Monthly Excel uploader</h2><p>Ek baar mein multiple monthly workbooks select karein. Har workbook ka alag month preview hoga; approval ke baad sab files batch mein import hongi.</p></div><span className="safe-label">Preview before save</span></div><div className="upload-row"><label className="file-pick"><Upload size={18}/>{busy?"Processing…":"Choose multiple .xlsx files"}<input type="file" accept=".xlsx" multiple disabled={busy} onChange={e=>{const files=Array.from(e.currentTarget.files||[]) as File[];if(files.length)void onFiles(files);e.currentTarget.value="";}}/></label><span className="upload-help">File picker mein Ctrl/Shift dabakar 6 months ki files ek saath select karein. Is screen par selected sab files current company mein import hongi.</span></div>
        {previews.length>0&&<div className="preview-box"><div className="preview-top"><div><b>{previews.length} workbook(s) ready</b><span>{previews.reduce((n,x)=>n+x.payments.length,0)} vendor summaries · {previews.reduce((n,x)=>n+x.trips.length,0).toLocaleString("en-IN")} route rows total</span></div><button className="primary-btn" onClick={()=>void importPreviews()} disabled={busy||!companyId}>{busy?<Loader2 className="spin"/>:<CheckCircle2 size={16}/>} Approve & import all</button></div>{previews.map((p,i)=><div key={`${p.fileName}-${p.monthKey}-${i}`} style={{borderTop:"1px solid #e5e7eb",paddingTop:12,marginTop:12}}><b>{p.fileName}</b><span style={{display:"block"}}>{monthLabel(p.monthKey)} · {p.payments.length} vendor summaries · {p.trips.length.toLocaleString("en-IN")} route rows</span><div className="preview-metrics"><div><span>Trip count</span><b>{p.payments.reduce((s,x)=>s+x.trip_count,0).toLocaleString("en-IN")}</b></div><div><span>Slab amount</span><b>{money(p.payments.reduce((s,x)=>s+x.slab_amount,0))}</b></div><div><span>Payable after TDS</span><b>{money(p.payments.reduce((s,x)=>s+x.payable_after_tds,0))}</b></div><div><span>Marked Paid</span><b>{money(p.payments.reduce((s,x)=>s+x.actual_paid_amount,0))}</b></div><div><span>Pending / unconfirmed</span><b>{money(p.payments.reduce((s,x)=>s+x.pending_amount,0))}</b></div></div>{p.warnings.length>0&&<ul className="warnings">{p.warnings.slice(0,8).map((w,j)=><li key={j}>{w}</li>)}</ul>}</div>)}<p className="muted-small">Duplicate protection: same company + month + Trip ID dobara insert nahi hoga. Har workbook ka separate import batch record banega.</p></div>}
      </section>
      {selectedVendor&&vendor?<section className="vendor-detail"><div className="detail-head"><button className="outline-btn" onClick={()=>setSelectedVendor(null)}><ArrowLeft size={15}/> All vendors</button><div><h2>{vendor.vendor_name}</h2><p>Vendor complete ledger · {company?.name}</p></div></div><div className="detail-kpis"><Kpi label="All-time trips" value={String(vendorPayments.reduce((s,p)=>s+Number(p.trip_count),0))}/><Kpi label="Payable" value={money(vendorPayments.reduce((s,p)=>s+Number(p.payable_after_tds),0))}/><Kpi label="Advance" value={money(vendorPayments.reduce((s,p)=>s+Number(p.advance_amount),0))}/><Kpi label="Net paid column" value={money(vendorPayments.reduce((s,p)=>s+Number(p.net_paid_amount),0))}/><Kpi label="Marked paid" value={money(vendorPayments.reduce((s,p)=>s+Number(p.actual_paid_amount),0))}/><Kpi label="Pending" value={money(vendorPayments.reduce((s,p)=>s+Number(p.pending_amount),0))}/></div><div className="detail-grid"><section className="data-card"><h3><Wallet size={17}/> Month-wise payment ledger</h3><div className="table-scroll"><table><thead><tr><th>Month</th><th>Trips</th><th>Slab</th><th>TDS</th><th>Payable</th><th>Penalty</th><th>Advance</th><th>Net Paid*</th><th>Marked paid</th><th>Pending</th><th>Status</th></tr></thead><tbody>{vendorPayments.map(p=><tr key={p.id}><td>{monthLabel(p.month_key)}</td><td>{p.trip_count}</td><td>{money(Number(p.slab_amount))}</td><td>{money(Number(p.tds_amount))}</td><td>{money(Number(p.payable_after_tds))}</td><td>{money(Number(p.penalty_amount))}</td><td>{money(Number(p.advance_amount))}</td><td>{money(Number(p.net_paid_amount))}</td><td>{money(Number(p.actual_paid_amount))}</td><td>{money(Number(p.pending_amount))}</td><td><span className={p.payment_status==="Paid"?"status-paid":"status-check"}>{p.payment_status}</span></td></tr>)}</tbody></table>{!vendorPayments.length&&<p className="empty-state">No payment summary for this vendor.</p>}</div><p className="muted-small">*Net Paid source workbook ka column hai. Actual bank payment ka confirmation status alag verify karein.</p></section><section className="data-card"><h3><Bus size={17}/> Route trip history ({vendorTrips.length})</h3><div className="table-scroll"><table><thead><tr><th>Date</th><th>Trip ID</th><th>Direction</th><th>Shift</th><th>Cab</th><th>Vehicle</th><th>Zone</th><th>Rate</th><th>Employees</th></tr></thead><tbody>{vendorTrips.map(t=><tr key={t.id}><td>{t.trip_date}</td><td>{t.trip_id}</td><td>{t.trip_direction}</td><td>{t.shift}</td><td>{t.cab_type}</td><td>{t.vehicle_registration}</td><td>{t.billing_zone}</td><td>{money(Number(t.slab_rate))}</td><td>{t.travelled_emp_count}/{t.planned_emp_count}</td></tr>)}</tbody></table>{!vendorTrips.length&&<p className="empty-state">No route trips for selected month.</p>}</div></section></div></section>:<section className="vendor-list-card"><div className="list-head"><div><h2>Vendor directory</h2><p>Vendor par click karein — monthly payment aur har route ka detail khulega.</p></div><div className="vendor-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search vendor name"/></div></div><div className="vendor-grid">{visibleVendors.map(v=>{const ps=payments.filter(p=>p.company_id===companyId&&p.vendor_id===v.id);const ts=trips.filter(t=>t.company_id===companyId&&t.vendor_id===v.id);return <button key={v.id} className="vendor-tile" onClick={()=>setSelectedVendor(v.id)}><span className="vendor-avatar">{v.vendor_name.slice(0,1).toUpperCase()}</span><b>{v.vendor_name}</b><span>{ps.reduce((s,p)=>s+Number(p.trip_count),0).toLocaleString("en-IN")} trips · {ps.length} payment months</span><strong>{money(ps.reduce((s,p)=>s+Number(p.net_paid_amount),0))}</strong><small>{ts.length.toLocaleString("en-IN")} route records · View details →</small></button>;})}{!visibleVendors.length&&<div className="empty-state">Is company ka transport data abhi upload nahi hua. Monthly Excel file upload karein.</div>}</div></section>}
      <section className="data-card batch-card"><h3><CalendarDays size={17}/> Import history</h3><div className="table-scroll"><table><thead><tr><th>Date</th><th>File</th><th>Month</th><th>Routes</th><th>Inserted</th><th>Duplicates</th><th>Payments</th><th>Status</th></tr></thead><tbody>{batches.filter(b=>b.company_id===companyId).map(b=><tr key={b.id}><td>{new Date(b.created_at).toLocaleString("en-IN")}</td><td>{b.file_name}</td><td>{monthLabel(b.month_key)}</td><td>{b.route_rows}</td><td>{b.routes_inserted}</td><td>{b.routes_duplicate}</td><td>{b.payments_inserted}</td><td>{b.status}</td></tr>)}</tbody></table>{!batches.some(b=>b.company_id===companyId)&&<p className="empty-state">No transport imports yet.</p>}</div></section>
    </>}
    <footer className="transport-footer"><ShieldCheck size={15}/> Private workspace · Supabase Row Level Security · Staff can view/import; admin controls edits and deletions.</footer>
  </div>;
}
function Kpi({label,value}:{label:string;value:string}){return <div className="transport-kpi"><span>{label}</span><strong>{value}</strong></div>;}
