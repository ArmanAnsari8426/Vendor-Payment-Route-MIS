"use client";

import ExcelJS from "exceljs";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ArrowLeft, Bus, CalendarDays, CheckCircle2, FileSpreadsheet, Loader2, RefreshCw, Search, ShieldCheck, Upload, Wallet } from "lucide-react";
import "./transport.css";

type Company = { id: string; name: string; code: string };
type Vendor = { id: string; company_id: string; vendor_name: string; vendor_key: string };
type Payment = { id: string; company_id: string; vendor_id: string; month_key: string; trip_count: number; slab_amount: number; tds_amount: number; payable_after_tds: number; penalty_amount: number; advance_amount: number; net_paid_amount: number; actual_paid_amount: number; pending_amount: number; payment_status: string; source_file: string | null };
type MisTransaction = { id: string; company_id: string; transaction_date: string; party_name: string | null; description: string | null; amount: number; transaction_type: string; remarks: string | null } ;
type Trip = { id: string; company_id: string; vendor_id: string | null; month_key: string; trip_date: string | null; trip_id: string; office: string | null; trip_direction: string | null; shift: string | null; cab_type: string | null; landmark: string | null; billing_zone: string | null; slab_rate: number | null; tds_amount: number | null; vehicle_registration: string | null; vendor_name: string | null; planned_emp_count: number | null; travelled_emp_count: number | null };
type PaymentDraft = { vendor_name: string; vendor_key: string; trip_count: number; slab_amount: number; tds_amount: number; payable_after_tds: number; penalty_amount: number; advance_amount: number; net_paid_amount: number; actual_paid_amount: number; pending_amount: number; payment_status: string };
type TripDraft = Omit<Trip, "id" | "vendor_id" | "company_id"> & { vendor_key: string; source_file: string; source_row: number };
type Preview = { monthKey: string; payments: PaymentDraft[]; trips: TripDraft[]; warnings: string[]; fileName: string; companyCode: string; companyId: string; matchInfo?: { matchedVendors:number; newVendors:number; duplicateTrips:number; knownVehicles:number } };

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

const headerKey = (v: unknown) => keyName(str(v));
function companyCodeFromFile(fileName: string): string {
  const n = keyName(fileName);
  if (n.includes("southsquare") || n.includes("southsquar") || n.includes("southsq")) return "SOUTHSQ";
  if (n.includes("knack")) return "KNACK";
  if (n.includes("crystal")) return "CRYSTAL";
  if (n.includes("telus")) return "TELUS";
  if (n.includes("skysun")) return "SKYSUN";
  if (n.includes("coronis")) return "CORONIS";
  if (/\btp\b/i.test(fileName) || n.startsWith("tp")) return "TP";
  return "";
}
function headerAliases(raw: string): string {
  const k = headerKey(raw);
  const aliases: Record<string,string> = {
    srno:"srno", serialno:"srno", tripno:"srno", tripid:"tripid", tripidentifier:"tripid",
    tripdate:"tripdate", date:"tripdate", cabno:"vehicle", cabnumber:"vehicle", cabregistration:"vehicle",
    vehicleno:"vehicle", vehicleregistration:"vehicle", registrationno:"vehicle",
    vendorname:"vendor", drivername:"vendor", ownername:"vendor", suppliername:"vendor",
    pickupdrop:"direction", tripdirection:"direction", direction:"direction",
    cabtype:"cabtype", vehicletype:"cabtype", slabrate:"slab", amount:"slab",
    tds15:"tds", tds:"tds", netdue:"netdue", netdeu:"netdue", netpayable:"netdue",
    location:"location", landmark:"landmark", billingzone:"zone", zone:"zone",
    office:"office", shift:"shift", plannedempcount:"planned", plannedemployees:"planned",
    travelledempcount:"travelled", travelledemployees:"travelled",
    rowlabels:"rowlabels", countoftripid:"tripcount", countofsrno:"tripcount",
    sumofslabrate:"slabtotal", sumoftds15:"tdstotal", sumoftds15percent:"tdstotal",
    sumofpayableaftertds:"payable", sumofnetdue:"payable", sumofnetdeu:"payable",
    uberpenelty:"penalty", uberpenalty:"penalty", advance:"advance", netpaid:"netpaid",
    vendor:"vendor", status:"status", paymentstatus:"status"
  };
  return aliases[k] || k;
}
async function parseTransportWorkbook(file: File): Promise<Preview> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const warnings: string[] = [];
  const companyCode = companyCodeFromFile(file.name);
  if (!companyCode) warnings.push("Company filename se automatically identify nahi hui; import se pehle company select karein.");

  const findHeader = (ws: any, kind: "route"|"payment") => {
    for (let r=1; r<=Math.min(ws.rowCount,20); r++) {
      const map: Record<string,number> = {};
      ws.getRow(r).eachCell((c: { value: unknown }, i: number)=>{ const k=headerAliases(str(c.value)); if(k) map[k]=i; });
      const routeScore = Number(!!map.tripdate) + Number(!!map.vehicle) + Number(!!map.vendor) + Number(!!map.slab) + Number(!!(map.srno||map.tripid));
      const paymentScore = Number(!!map.vendor) + Number(!!map.rowlabels) + Number(!!map.tripcount) + Number(!!(map.payable||map.netpaid));
      if (kind==="route" && routeScore>=4) return {row:r,map};
      if (kind==="payment" && paymentScore>=3) return {row:r,map};
    }
    return null;
  };

  let routeSheet: any;
  let routeHeader: {row:number;map:Record<string,number>} | null = null;
  for (const ws of wb.worksheets) {
    const h=findHeader(ws,"route");
    if (h) { routeSheet=ws; routeHeader=h; break; }
  }
  if (!routeSheet || !routeHeader) throw new Error("Kisi sheet mein Date + Cab No + Vendor Name + Slab Rate jaise route headers nahi mile. File ka format identify nahi ho saka.");

  let monthKey = "";
  for (const ws of wb.worksheets) {
    for (let r=1;r<=Math.min(ws.rowCount,8);r++) {
      const vals=(ws.getRow(r).values as unknown[]).map(str);
      const monthCell=vals.find(v=>/month\s+of/i.test(v));
      if (monthCell) monthKey=monthKeyFrom(monthCell);
    }
  }
  if (!monthKey) {
    const m=file.name.match(/(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[-_ ]?(\d{2,4})/i);
    if (m) monthKey=monthKeyFrom(`${m[1]}-${m[2]}`);
  }

  const rh=routeHeader.map;
  const rc=(k:string)=>rh[k]||0;
  const trips: TripDraft[]=[];
  for(let r=routeHeader.row+1;r<=routeSheet.rowCount;r++){
    const row=routeSheet.getRow(r);
    const raw=(k:string)=>rc(k)?row.getCell(rc(k)).value:null;
    const name=str(raw("vendor"));
    const date=dateISO(raw("tripdate"));
    const srno=str(raw("srno"));
    const rawTrip=str(raw("tripid"));
    const tripId=rawTrip || (srno ? `SS-${srno}` : "");
    if(!name&&!date&&!str(raw("vehicle"))) continue;
    if(!name||!date||!tripId){warnings.push(`${routeSheet.name} row ${r}: vendor, date ya trip/serial number missing; row skip hui.`);continue;}
    const mk=monthKey||date.slice(0,7);
    if(!monthKey) monthKey=mk;
    const vehicle=str(raw("vehicle"));
    trips.push({
      vendor_key:keyName(name), month_key:mk, trip_date:date, trip_id:tripId,
      office:str(raw("office"))||null, trip_direction:str(raw("direction"))||null,
      shift:timeText(raw("shift")), cab_type:str(raw("cabtype"))||null,
      landmark:str(raw("landmark"))||null, billing_zone:str(raw("zone"))||null,
      slab_rate:num(raw("slab")), tds_amount:num(raw("tds")), vehicle_registration:vehicle||null,
      vendor_name:name, planned_emp_count:rc("planned")?Math.round(num(raw("planned"))):null,
      travelled_emp_count:rc("travelled")?Math.round(num(raw("travelled"))):null,
      source_file:file.name, source_row:r
    });
  }
  if(!trips.length) throw new Error(`Sheet '${routeSheet.name}' mein koi valid trip row nahi mili.`);
  if(!monthKey) monthKey=trips[0].month_key;
  const routeMonths=[...new Set(trips.map(t=>t.trip_date?.slice(0,7)).filter(Boolean))];
  if(routeMonths.some(m=>m!==monthKey)) warnings.push(`File month ${monthKey} hai, route dates mein ${routeMonths.join(", ")} mile. Import se pehle verify karein.`);

  // Find a vendor-payment pivot/table in any other sheet. If absent, safely derive payable summaries from route rows.
  let paymentSheet: any;
  let paymentHeader: {row:number;map:Record<string,number>} | null = null;
  for(const ws of wb.worksheets){
    const h=findHeader(ws,"payment");
    if(h && (ws!==routeSheet || h.row!==routeHeader.row)){paymentSheet=ws;paymentHeader=h;break;}
  }
  const paymentMap=new Map<string,PaymentDraft>();
  const addPayment=(item:PaymentDraft)=>{
    const prev=paymentMap.get(item.vendor_key);
    if(!prev) paymentMap.set(item.vendor_key,item);
    else {
      prev.trip_count+=item.trip_count; prev.slab_amount+=item.slab_amount; prev.tds_amount+=item.tds_amount;
      prev.payable_after_tds+=item.payable_after_tds; prev.penalty_amount+=item.penalty_amount;
      prev.advance_amount+=item.advance_amount; prev.net_paid_amount+=item.net_paid_amount;
      prev.actual_paid_amount+=item.actual_paid_amount; prev.pending_amount+=item.pending_amount;
      if(prev.payment_status!==item.payment_status) prev.payment_status="Mixed / Review";
    }
  };

  if(paymentSheet && paymentHeader){
    const pm=paymentHeader.map, pc=(k:string)=>pm[k]||0;
    const vendorColumn=pc("vendor"), rowLabelColumn=pc("rowlabels"), tripCountColumn=pc("tripcount");
    for(let r=paymentHeader.row+1;r<=paymentSheet.rowCount;r++){
      const row=paymentSheet.getRow(r);
      const name=vendorColumn?str(row.getCell(vendorColumn).value):"";
      const rowLabel=rowLabelColumn?str(row.getCell(rowLabelColumn).value):"";
      const count=tripCountColumn?num(row.getCell(tripCountColumn).value):0;
      // Summary row has vendor name + vehicle/row label + positive trip count. Child rows are ignored.
      if(!name||!rowLabel||count<=0) continue;
      const k=keyName(name);
      const status=pc("status")?str(row.getCell(pc("status")).value):str(row.getCell(10).value);
      const payable=pc("payable")?num(row.getCell(pc("payable")).value):0;
      const netPaid=pc("netpaid")?num(row.getCell(pc("netpaid")).value):0;
      const paid=status.toLowerCase()==="paid";
      addPayment({
        vendor_name:name,vendor_key:k,trip_count:count,
        slab_amount:pc("slabtotal")?num(row.getCell(pc("slabtotal")).value):0,
        tds_amount:pc("tdstotal")?num(row.getCell(pc("tdstotal")).value):0,
        payable_after_tds:payable || (netPaid>0?netPaid:0),
        penalty_amount:pc("penalty")?num(row.getCell(pc("penalty")).value):0,
        advance_amount:pc("advance")?num(row.getCell(pc("advance")).value):0,
        net_paid_amount:netPaid,
        actual_paid_amount:paid?netPaid:0,
        pending_amount:paid?0:(payable || netPaid),
        payment_status:paid?"Paid":(status||"Unconfirmed")
      });
    }
  }

  if(!paymentMap.size){
    const byVendor=new Map<string,PaymentDraft>();
    for(const t of trips){
      const k=t.vendor_key;
      let p=byVendor.get(k);
      if(!p){p={vendor_name:t.vendor_name||"Unknown",vendor_key:k,trip_count:0,slab_amount:0,tds_amount:0,payable_after_tds:0,penalty_amount:0,advance_amount:0,net_paid_amount:0,actual_paid_amount:0,pending_amount:0,payment_status:"Unconfirmed"};byVendor.set(k,p);}
      p.trip_count++;p.slab_amount+=Number(t.slab_rate||0);p.tds_amount+=Number(t.tds_amount||0);
      p.payable_after_tds+=Math.max(0,Number(t.slab_rate||0)-Number(t.tds_amount||0));
      p.pending_amount=p.payable_after_tds;
    }
    byVendor.forEach(addPayment);
    warnings.push("Separate payment summary detect nahi hui. Vendor payment summaries route rows se calculate ki gayi hain; actual paid amount zero aur status Unconfirmed rakha gaya hai.");
  }
  if(!paymentMap.size) throw new Error("Payment summary ya route-based vendor totals generate nahi ho sake.");

  // Deduplicate trip IDs inside the workbook, preserving the first source row and flagging conflicts.
  const uniqueTrips=new Map<string,TripDraft>(); let duplicateCount=0;
  for(const t of trips){
    const k=`${t.month_key}|${keyName(t.trip_id)}`;
    const old=uniqueTrips.get(k);
    if(!old) uniqueTrips.set(k,t);
    else {duplicateCount++;if(old.vendor_key!==t.vendor_key||keyReg(old.vehicle_registration||"")!==keyReg(t.vehicle_registration||"")||Number(old.slab_rate||0)!==Number(t.slab_rate||0)) warnings.push(`Trip ${t.trip_id} duplicate hai aur details conflict karti hain; pehli row rakhi gayi.`);}
  }
  if(duplicateCount) warnings.push(`${duplicateCount} duplicate trip rows preview se hata di gayi.`);
  const finalTrips=[...uniqueTrips.values()];
  const paymentTripTotal=[...paymentMap.values()].reduce((a,p)=>a+p.trip_count,0);
  const paymentSlabTotal=[...paymentMap.values()].reduce((a,p)=>a+p.slab_amount,0);
  const routeSlabTotal=finalTrips.reduce((a,t)=>a+Number(t.slab_rate||0),0);
  if(paymentTripTotal!==finalTrips.length) warnings.push(`Payment summary trip count (${paymentTripTotal}) aur route trips (${finalTrips.length}) match nahi karte.`);
  if(paymentSlabTotal>0 && Math.abs(paymentSlabTotal-routeSlabTotal)>0.01) warnings.push(`Payment slab total (${money(paymentSlabTotal)}) aur route slab total (${money(routeSlabTotal)}) match nahi karte.`);
  return {monthKey,payments:[...paymentMap.values()],trips:finalTrips,warnings,fileName:file.name,companyCode,companyId:""};
}

export default function TransportPage(){
  const [session,setSession]=useState<any>(null); const [workspace,setWorkspace]=useState(""); const [role,setRole]=useState("staff");
  const [companies,setCompanies]=useState<Company[]>([]); const [companyId,setCompanyId]=useState("");
  const [vendors,setVendors]=useState<Vendor[]>([]); const [payments,setPayments]=useState<Payment[]>([]); const [trips,setTrips]=useState<Trip[]>([]); const [batches,setBatches]=useState<any[]>([]); const [misTransactions,setMisTransactions]=useState<MisTransaction[]>([]);
  const [previews,setPreviews]=useState<Preview[]>([]); const [fileIssues,setFileIssues]=useState<string[]>([]); const [selectedVendor,setSelectedVendor]=useState<string|null>(null); const [monthFilter,setMonthFilter]=useState("all"); const [search,setSearch]=useState("");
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
      const [v,p,t,b,mis] = await Promise.all([
        fetchAll("transport_vendors", "id,company_id,vendor_name,vendor_key", "vendor_name"),
        fetchAll("transport_vendor_monthly_payments", "*", "month_key"),
        fetchAll("transport_route_trips", "*", "trip_date"),
        fetchAll("transport_import_batches", "*", "created_at"),
        fetchAll("transactions", "id,company_id,transaction_date,party_name,description,amount,transaction_type,remarks", "transaction_date")
      ]);
      setVendors(v as Vendor[]);setPayments(p as Payment[]);setTrips(t as Trip[]);setBatches(b as any[]);setMisTransactions(mis as MisTransaction[]);
    } catch (e:any) { setError(`Transport tables load nahi hui. migration_v3_transport.sql check karein. ${e?.message||""}`); }
    setLoading(false);
  },[session,companyId]);
  useEffect(()=>{if(session)void load();},[session,load]);
  const company=companies.find(c=>c.id===companyId);
  const companyVendors=useMemo(()=>vendors.filter(v=>payments.some(p=>p.vendor_id===v.id&&p.company_id===companyId)||trips.some(t=>t.vendor_id===v.id&&t.company_id===companyId)),[vendors,payments,trips,companyId]);
  const companyPayments=payments.filter(p=>p.company_id===companyId&&(monthFilter==="all"||p.month_key===monthFilter));
  const companyTrips=trips.filter(t=>t.company_id===companyId&&(monthFilter==="all"||t.month_key===monthFilter));
  const visibleVendors=companyVendors.filter(v=>{const q=keyName(search);return !q||keyName(v.vendor_name).includes(q)||trips.some(t=>t.company_id===companyId&&t.vendor_id===v.id&&keyReg(t.vehicle_registration||"").includes(keyReg(search)));}).sort((a,b)=>a.vendor_name.localeCompare(b.vendor_name));
  const totals=companyPayments.reduce((a,p)=>({trips:a.trips+Number(p.trip_count),slab:a.slab+Number(p.slab_amount),tds:a.tds+Number(p.tds_amount),payable:a.payable+Number(p.payable_after_tds),advance:a.advance+Number(p.advance_amount),penalty:a.penalty+Number(p.penalty_amount),net:a.net+Number(p.net_paid_amount),paid:a.paid+Number(p.actual_paid_amount),pending:a.pending+Number(p.pending_amount)}),{trips:0,slab:0,tds:0,payable:0,advance:0,penalty:0,net:0,paid:0,pending:0});
  const months=[...new Set(payments.filter(p=>p.company_id===companyId).map(p=>p.month_key))].sort().reverse();
  const companyMisTransactions=misTransactions.filter(x=>x.company_id===companyId);
  const reconciliationMonths=[...new Set([
    ...payments.filter(x=>x.company_id===companyId).map(x=>x.month_key),
    ...trips.filter(x=>x.company_id===companyId).map(x=>x.month_key),
    ...batches.filter(x=>x.company_id===companyId).map(x=>x.month_key),
    ...companyMisTransactions.map(x=>(x.transaction_date||"").slice(0,7)).filter(Boolean)
  ])].sort().reverse();
  const monthReconciliation=reconciliationMonths.map(month=>{
    const monthPayments=payments.filter(x=>x.company_id===companyId&&x.month_key===month);
    const monthTrips=trips.filter(x=>x.company_id===companyId&&x.month_key===month);
    const monthBatches=batches.filter(x=>x.company_id===companyId&&x.month_key===month);
    const monthMis=companyMisTransactions.filter(x=>(x.transaction_date||"").slice(0,7)===month);
    const completed=monthBatches.some(x=>x.status==="completed");
    const failed=monthBatches.some(x=>x.status==="failed");
    const processing=monthBatches.some(x=>x.status==="processing");
    const importStatus=completed?(failed?"Completed · some files failed":"Completed"):processing?"Processing":failed?"Failed":(monthPayments.length||monthTrips.length)?"Existing data · no batch record":"Not imported";
    const partyKeys=new Set(monthMis.map(x=>keyName(x.party_name||"" )).filter(Boolean));
    const matchedVendors=new Set(monthPayments.map(x=>vendors.find(v=>v.id===x.vendor_id)?.vendor_key||"").filter(k=>k&&partyKeys.has(k)));
    const misTotal=monthMis.reduce((a,x)=>a+Number(x.amount||0),0);
    const misPaid=monthMis.filter(x=>x.transaction_type==="paid").reduce((a,x)=>a+Number(x.amount||0),0);
    const misAdvance=monthMis.filter(x=>x.transaction_type==="advance").reduce((a,x)=>a+Number(x.amount||0),0);
    return {month,importStatus,batchCount:monthBatches.length,routeCount:monthTrips.length,paymentCount:monthPayments.length,misCount:monthMis.length,misTotal,misPaid,misAdvance,matchedVendorCount:matchedVendors.size,unmatchedVendorCount:Math.max(0,monthPayments.length-matchedVendors.size)};
  });
  const vendor=vendors.find(v=>v.id===selectedVendor);
  const vendorPayments=payments.filter(p=>p.company_id===companyId&&p.vendor_id===selectedVendor).map(p=>{
    const v=vendors.find(x=>x.id===p.vendor_id); const normalizedVendor=keyName(v?.vendor_name||"");
    const matchingMis=companyMisTransactions.filter(x=>(x.transaction_date||"").slice(0,7)===p.month_key&&keyName(x.party_name||"")===normalizedVendor&&x.transaction_type==="paid");
    const misPaid=matchingMis.reduce((sum,x)=>sum+Math.abs(Number(x.amount||0)),0);
    const excelPaid=Math.max(0,Number(p.actual_paid_amount||0));
    // Same payment can exist in Excel and MIS; use the larger verified source, never add both.
    const verifiedPaid=Math.max(excelPaid,misPaid);
    const payable=Math.max(0,Number(p.payable_after_tds||0));
    const pending=Math.max(0,payable-verifiedPaid);
    let status="Pending";
    if(excelPaid>0&&misPaid>0&&Math.abs(excelPaid-misPaid)>0.01) status="Mismatch — Review Required";
    else if(verifiedPaid>=payable-0.01&&payable>0) status="Confirmed Paid";
    else if(verifiedPaid>0) status="Partially Paid";
    else status="Pending";
    if(misPaid>0&&excelPaid===0) status=verifiedPaid>=payable-0.01&&payable>0?"Confirmed Paid":"MIS payment matched";
    if(excelPaid>0&&misPaid===0) status=verifiedPaid>=payable-0.01&&payable>0?"Excel payment recorded · MIS missing":"Excel payment recorded · MIS missing";
    return {...p,actual_paid_amount:verifiedPaid,pending_amount:pending,payment_status:status,mis_paid_amount:misPaid,excel_paid_amount:excelPaid,mis_payment_count:matchingMis.length};
  }).sort((a,b)=>b.month_key.localeCompare(a.month_key));
  const vendorTrips=trips.filter(t=>t.company_id===companyId&&t.vendor_id===selectedVendor&&(monthFilter==="all"||t.month_key===monthFilter)).sort((a,b)=>(b.trip_date||"").localeCompare(a.trip_date||""));

  async function onFiles(files:File[]){
    if(!files.length)return;
    setBusy(true);setError("");setNotice("");setPreviews([]);setFileIssues([]);
    const parsed:Preview[]=[];const issues:string[]=[];
    for(const file of files){
      try{
        const item=await parseTransportWorkbook(file);
        const detected=companies.find(c=>c.code.toUpperCase()===item.companyCode);
        const assigned=detected?.id||companyId;
        if(!item.companyCode) item.warnings.push("Company manually select karein; filename se detect nahi hui.");
        else if(!detected) item.warnings.push(`Company code ${item.companyCode} detect hua, lekin workspace mein ye company nahi mili. Sahi company manually select karein.`);
        item.companyId=assigned;
        const oldVendors=vendors.filter(v=>v.company_id===assigned);
        const oldVendorKeys=new Set(oldVendors.map(v=>v.vendor_key));
        const incomingVendorKeys=[...new Set(item.payments.map(p=>p.vendor_key))];
        const oldCompanyTrips=trips.filter(t=>t.company_id===assigned);
        const oldMonthTrips=oldCompanyTrips.filter(t=>t.month_key===item.monthKey);
        const oldTripKeys=new Set(oldMonthTrips.map(t=>keyName(t.trip_id)));
        const duplicateTrips=item.trips.filter(t=>oldTripKeys.has(keyName(t.trip_id))).length;
        const oldVehicles=new Set(oldCompanyTrips.map(t=>keyReg(t.vehicle_registration||"")).filter(Boolean));
        const incomingVehicles=new Set(item.trips.map(t=>keyReg(t.vehicle_registration||"")).filter(Boolean));
        item.matchInfo={
          matchedVendors:incomingVendorKeys.filter(k=>oldVendorKeys.has(k)).length,
          newVendors:incomingVendorKeys.filter(k=>!oldVendorKeys.has(k)).length,
          duplicateTrips,
          knownVehicles:[...incomingVehicles].filter(k=>oldVehicles.has(k)).length
        };
        parsed.push(item);
      }catch(e:any){issues.push(`${file.name}: ${e?.message||"File parse nahi hui."}`);}
    }
    setPreviews(parsed);setFileIssues(issues);
    if(parsed.length)setNotice(`${parsed.length} workbook ka preview ready hai. Har file ki company aur month verify karein.`);
    if(!parsed.length)setError("Koi workbook preview ke liye parse nahi hui. Neeche file-wise reason dekhein.");
    setBusy(false);
  }

  async function importOne(preview:Preview){
    const targetCompany=preview.companyId;
    if(!targetCompany)throw new Error(`${preview.fileName}: company select nahi hui.`);
    const {data:batch,error:be}=await supabase.from("transport_import_batches").insert({workspace_id:workspace,company_id:targetCompany,file_name:preview.fileName,month_key:preview.monthKey,route_rows:preview.trips.length,payment_rows:preview.payments.length,status:"processing"}).select("id").single();
    if(be||!batch)throw new Error(`${preview.fileName}: import batch create nahi hua. ${be?.message||""}`);
    try{
      const vendorNames=new Map<string,string>();
      preview.payments.forEach(x=>vendorNames.set(x.vendor_key,x.vendor_name));
      preview.trips.forEach(x=>vendorNames.set(x.vendor_key,x.vendor_name||"Unknown"));
      const vendorRows=[...vendorNames.entries()].map(([vendor_key,vendor_name])=>({workspace_id:workspace,company_id:targetCompany,vendor_name,vendor_key}));
      const uniqueVendors=[...new Map(vendorRows.map(x=>[x.vendor_key,x])).values()];
      const {error:ve}=await supabase.from("transport_vendors").upsert(uniqueVendors,{onConflict:"workspace_id,company_id,vendor_key",ignoreDuplicates:true});if(ve)throw ve;
      const {data:allV,error:fe}=await supabase.from("transport_vendors").select("id,vendor_key").eq("workspace_id",workspace).eq("company_id",targetCompany);if(fe)throw fe;
      const ids=new Map((allV||[]).map((x:any)=>[x.vendor_key,x.id]));
      const payRows=preview.payments.map(x=>({workspace_id:workspace,company_id:targetCompany,vendor_id:ids.get(x.vendor_key),month_key:preview.monthKey,trip_count:x.trip_count,slab_amount:x.slab_amount,tds_amount:x.tds_amount,payable_after_tds:x.payable_after_tds,penalty_amount:x.penalty_amount,advance_amount:x.advance_amount,net_paid_amount:x.net_paid_amount,actual_paid_amount:x.actual_paid_amount,pending_amount:x.pending_amount,payment_status:x.payment_status,source_file:preview.fileName})).filter(x=>x.vendor_id);
      const uniquePayRows=[...new Map(payRows.map(x=>[`${x.vendor_id}|${x.month_key}`,x])).values()];
      const {data:payInserted,error:pe}=await supabase.from("transport_vendor_monthly_payments").upsert(uniquePayRows,{onConflict:"workspace_id,company_id,vendor_id,month_key",ignoreDuplicates:true}).select("id");if(pe)throw pe;
      let routeInserted=0;const chunk=250;
      const uniqueRouteMap=new Map<string,TripDraft>();
      for(const trip of preview.trips){const k=`${trip.month_key}|${keyName(trip.trip_id)}`;if(!uniqueRouteMap.has(k))uniqueRouteMap.set(k,trip);}
      const uniqueTrips=[...uniqueRouteMap.values()];
      for(let i=0;i<uniqueTrips.length;i+=chunk){
        const rows=uniqueTrips.slice(i,i+chunk).map(x=>({workspace_id:workspace,company_id:targetCompany,vendor_id:ids.get(x.vendor_key)||null,month_key:preview.monthKey,trip_date:x.trip_date,trip_id:x.trip_id,office:x.office,trip_direction:x.trip_direction,shift:x.shift,cab_type:x.cab_type,landmark:x.landmark,billing_zone:x.billing_zone,slab_rate:x.slab_rate,tds_amount:x.tds_amount,vehicle_registration:x.vehicle_registration,vendor_name:x.vendor_name,planned_emp_count:x.planned_emp_count,travelled_emp_count:x.travelled_emp_count,source_file:preview.fileName,source_row:x.source_row}));
        const {data,error:re}=await supabase.from("transport_route_trips").upsert(rows,{onConflict:"workspace_id,company_id,month_key,trip_id",ignoreDuplicates:true}).select("id");if(re)throw re;
        routeInserted+=data?.length||0;
      }
      const paymentInserted=payInserted?.length||0;
      const {error:ue}=await supabase.from("transport_import_batches").update({routes_inserted:routeInserted,routes_duplicate:uniqueTrips.length-routeInserted,payments_inserted:paymentInserted,payments_duplicate:uniquePayRows.length-paymentInserted,status:"completed"}).eq("id",batch.id);if(ue)throw ue;
      return `${preview.fileName}: ${routeInserted} new trips, ${uniqueTrips.length-routeInserted} duplicate trips skipped, ${paymentInserted} payment summaries`;
    }catch(e:any){
      await supabase.from("transport_import_batches").update({status:"failed",error_message:e?.message||"Import failed"}).eq("id",batch.id);
      throw e;
    }
  }

  async function importAll(){
    if(!previews.length||!workspace)return;
    const ready=previews.filter(p=>p.companyId);
    if(!ready.length){setError("Har file ke liye company select karein.");return;}
    setBusy(true);setError("");setNotice("");
    const results:string[]=[];const failures:string[]=[];
    for(const item of ready){try{results.push(await importOne(item));}catch(e:any){failures.push(`${item.fileName}: ${e?.message||"Import failed."}`);}}
    setNotice(`${results.length} file(s) import hui. ${results.join(" | ")}`);
    if(failures.length)setError(`Kuch files import nahi hui: ${failures.join(" | ")}`);
    setPreviews(ready.filter(p=>failures.some(f=>f.startsWith(p.fileName))));
    await load();setBusy(false);
  }

  const vehicleMatches=search.trim().length>=3?trips.filter(t=>keyReg(t.vehicle_registration||"").includes(keyReg(search))).slice(0,100):[];

  if(!session)return <div className="transport-login"><div className="transport-card"><ShieldCheck size={34}/><h1>Private MIS login required</h1><p>Transport MIS dekhne ke liye pehle main MIS mein sign in karein.</p><a href="/">Back to MIS login</a></div></div>;
  return <div className="transport-page"><header className="transport-header"><a className="backlink" href="/"><ArrowLeft size={16}/> Main MIS</a><div><span className="eyebrow">PRIVATE COMPANY MIS / TRANSPORT</span><h1>Vendor Payment & Route MIS</h1><p>Monthly upload · Vendor ledger · Complete route history</p></div><span className="role-chip">{role.toUpperCase()}</span></header>
    {error&&<div className="alert error-alert">{error}</div>}{notice&&<div className="alert success-alert"><CheckCircle2 size={17}/>{notice}</div>}
    <section className="transport-controls"><label>Company<select value={companyId} onChange={e=>{setCompanyId(e.target.value);setSelectedVendor(null);setMonthFilter("all");setPreviews([]);}}>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Month<select value={monthFilter} onChange={e=>setMonthFilter(e.target.value)}><option value="all">All months</option>{months.map(m=><option key={m} value={m}>{monthLabel(m)}</option>)}</select></label><button className="outline-btn" onClick={()=>void load()} disabled={loading}><RefreshCw size={15}/> Refresh</button></section>
    {loading?<div className="loading"><Loader2 className="spin"/> Loading vendor and route records…</div>:<>
      <section className="transport-kpis"><Kpi label="Vendor count" value={String(companyVendors.length)}/><Kpi label="Route trips" value={totals.trips.toLocaleString("en-IN")}/><Kpi label="Slab billing" value={money(totals.slab)}/><Kpi label="Payable after TDS" value={money(totals.payable)}/><Kpi label="Advance" value={money(totals.advance)}/><Kpi label="Penalty" value={money(totals.penalty)}/><Kpi label="Net paid column" value={money(totals.net)}/><Kpi label="Marked paid" value={money(totals.paid)}/><Kpi label="Pending / unconfirmed" value={money(totals.pending)}/></section>
      <section className="upload-card"><div className="upload-heading"><div><h2><FileSpreadsheet size={20}/> Smart multi-company Excel uploader</h2><p>Different companies aur different Excel formats ki multiple monthly files ek saath select karein. System sheets, headers, month aur company identify karega; preview ke baad hi save hoga.</p></div><span className="safe-label">Analyse · Match · Preview</span></div><div className="upload-row"><label className="file-pick"><Upload size={18}/>{busy?"Analysing…":"Choose multiple .xlsx files"}<input type="file" accept=".xlsx" multiple disabled={busy} onChange={e=>{const fs=Array.from(e.target.files||[]);if(fs.length)void onFiles(fs);e.currentTarget.value="";}}/></label><span className="upload-help">6 ya zyada files ek baar mein select karein. Company filename se detect hogi; har preview mein company verify/change kar sakte hain.</span></div>
        {fileIssues.length>0&&<div className="warnings"><b>Files needing format review:</b><ul>{fileIssues.map((x,i)=><li key={i}>{x}</li>)}</ul></div>}
        {previews.length>0&&<div className="preview-box"><div className="preview-top"><div><b>{previews.length} workbook(s) analysed</b><span>{previews.reduce((n,p)=>n+p.trips.length,0).toLocaleString("en-IN")} trips · {previews.reduce((n,p)=>n+p.payments.length,0)} vendor summaries · {new Set(previews.map(p=>p.monthKey)).size} months</span></div><button className="primary-btn" onClick={()=>void importAll()} disabled={busy||previews.some(p=>!p.companyId)}>{busy?<Loader2 className="spin"/>:<CheckCircle2 size={16}/>} Approve & Import All</button></div>
          {previews.map((item,index)=><div className="file-preview" key={`${item.fileName}-${index}`}><div className="file-preview-head"><div><b>{item.fileName}</b><span>{monthLabel(item.monthKey)} · {item.trips.length.toLocaleString("en-IN")} trips · {item.payments.length} vendors</span></div><label className="preview-company">Company<select value={item.companyId} onChange={e=>setPreviews(old=>old.map((p,i)=>i===index?{...p,companyId:e.target.value}:p))}><option value="">Select company</option>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
            {item.matchInfo&&<p className="match-summary">MIS matching: {item.matchInfo.matchedVendors} existing vendors · {item.matchInfo.newVendors} new vendors · {item.matchInfo.knownVehicles} known vehicles · {item.matchInfo.duplicateTrips} existing trip IDs (will be skipped)</p>}
            <div className="preview-metrics"><div><span>Trip count</span><b>{item.payments.reduce((n,x)=>n+x.trip_count,0).toLocaleString("en-IN")}</b></div><div><span>Slab amount</span><b>{money(item.payments.reduce((n,x)=>n+x.slab_amount,0))}</b></div><div><span>Payable after TDS</span><b>{money(item.payments.reduce((n,x)=>n+x.payable_after_tds,0))}</b></div><div><span>Advance</span><b>{money(item.payments.reduce((n,x)=>n+x.advance_amount,0))}</b></div><div><span>Source Net Paid</span><b>{money(item.payments.reduce((n,x)=>n+x.net_paid_amount,0))}</b></div><div><span>Explicitly marked Paid</span><b>{money(item.payments.reduce((n,x)=>n+x.actual_paid_amount,0))}</b></div><div><span>Pending / unconfirmed</span><b>{money(item.payments.reduce((n,x)=>n+x.pending_amount,0))}</b></div></div>
            {item.warnings.length>0&&<ul className="warnings">{item.warnings.slice(0,8).map((w,i)=><li key={i}>{w}</li>)}</ul>}
          </div>)}
          <p className="muted-small">Duplicate protection: same company + month + Trip ID dobara insert nahi hoga. Existing monthly payment summaries duplicates par skip hongi. Paid sirf explicit Paid status se mark hoga.</p>
        </div>}
      </section>
      {selectedVendor&&vendor?<section className="vendor-detail"><div className="detail-head"><button className="outline-btn" onClick={()=>setSelectedVendor(null)}><ArrowLeft size={15}/> All vendors</button><div><h2>{vendor.vendor_name}</h2><p>Vendor complete ledger · {company?.name}</p></div></div><div className="detail-kpis"><Kpi label="All-time trips" value={String(vendorPayments.reduce((s,p)=>s+Number(p.trip_count),0))}/><Kpi label="Payable" value={money(vendorPayments.reduce((s,p)=>s+Number(p.payable_after_tds),0))}/><Kpi label="Advance" value={money(vendorPayments.reduce((s,p)=>s+Number(p.advance_amount),0))}/><Kpi label="Net paid column" value={money(vendorPayments.reduce((s,p)=>s+Number(p.net_paid_amount),0))}/><Kpi label="Marked paid" value={money(vendorPayments.reduce((s,p)=>s+Number(p.actual_paid_amount),0))}/><Kpi label="Pending" value={money(vendorPayments.reduce((s,p)=>s+Number(p.pending_amount),0))}/></div><div className="detail-grid"><section className="data-card"><h3><Wallet size={17}/> Month-wise payment ledger</h3><div className="table-scroll"><table><thead><tr><th>Month</th><th>Trips</th><th>Slab</th><th>TDS</th><th>Payable</th><th>Penalty</th><th>Advance</th><th>Net Paid*</th><th>Marked paid</th><th>Pending</th><th>Status</th></tr></thead><tbody>{vendorPayments.map(p=><tr key={p.id}><td>{monthLabel(p.month_key)}</td><td>{p.trip_count}</td><td>{money(Number(p.slab_amount))}</td><td>{money(Number(p.tds_amount))}</td><td>{money(Number(p.payable_after_tds))}</td><td>{money(Number(p.penalty_amount))}</td><td>{money(Number(p.advance_amount))}</td><td>{money(Number(p.net_paid_amount))}</td><td>{money(Number(p.actual_paid_amount))}</td><td>{money(Number(p.pending_amount))}</td><td><span className={p.payment_status==="Confirmed Paid"?"status-paid":"status-check"}>{p.payment_status}</span></td></tr>)}</tbody></table>{!vendorPayments.length&&<p className="empty-state">No payment summary for this vendor.</p>}</div><p className="muted-small">*Payment Excel ke explicit paid amount aur MIS ke paid transactions ko vendor+company+month se match karta hai. Dono source ka amount alag ho to mismatch; dono ka same payment double count nahi hota. Exact vendor-name match use hota hai; naam alag ho to manual review zaroori hai.</p></section><section className="data-card"><h3><Bus size={17}/> Route trip history ({vendorTrips.length})</h3><div className="table-scroll"><table><thead><tr><th>Date</th><th>Trip ID</th><th>Direction</th><th>Shift</th><th>Cab</th><th>Vehicle</th><th>Zone</th><th>Rate</th><th>Employees</th></tr></thead><tbody>{vendorTrips.map(t=><tr key={t.id}><td>{t.trip_date}</td><td>{t.trip_id}</td><td>{t.trip_direction}</td><td>{t.shift}</td><td>{t.cab_type}</td><td>{t.vehicle_registration}</td><td>{t.billing_zone}</td><td>{money(Number(t.slab_rate))}</td><td>{t.travelled_emp_count}/{t.planned_emp_count}</td></tr>)}</tbody></table>{!vendorTrips.length&&<p className="empty-state">No route trips for selected month.</p>}</div></section></div></section>:<section className="vendor-list-card"><div className="list-head"><div><h2>Vendor directory</h2><p>Vendor par click karein — monthly payment aur har route ka detail khulega.</p></div><div className="vendor-search"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search vendor or cab no. e.g. 6430"/></div></div>{vehicleMatches.length>0&&<section className="data-card vehicle-results"><h3><Bus size={17}/> Vehicle search results ({vehicleMatches.length})</h3><div className="table-scroll"><table><thead><tr><th>Cab No.</th><th>Vendor / Driver</th><th>Company</th><th>Date</th><th>Trip ID</th><th>Direction</th><th>Cab Type</th><th>Rate</th></tr></thead><tbody>{vehicleMatches.map(t=><tr key={t.id}><td><b>{t.vehicle_registration}</b></td><td>{t.vendor_name||"—"}</td><td>{companies.find(c=>c.id===t.company_id)?.name||"—"}</td><td>{t.trip_date||"—"}</td><td>{t.trip_id}</td><td>{t.trip_direction||"—"}</td><td>{t.cab_type||"—"}</td><td>{money(Number(t.slab_rate||0))}</td></tr>)}</tbody></table></div></section>}{search.trim().length>=3&&vehicleMatches.length===0&&<p className="muted-small">Is cab number ka route history record nahi mila. Vendor name se bhi search kar sakte hain.</p>}<div className="vendor-grid">{visibleVendors.map(v=>{const ps=payments.filter(p=>p.company_id===companyId&&p.vendor_id===v.id);const ts=trips.filter(t=>t.company_id===companyId&&t.vendor_id===v.id);return <button key={v.id} className="vendor-tile" onClick={()=>setSelectedVendor(v.id)}><span className="vendor-avatar">{v.vendor_name.slice(0,1).toUpperCase()}</span><b>{v.vendor_name}</b><span>{ps.reduce((s,p)=>s+Number(p.trip_count),0).toLocaleString("en-IN")} trips · {ps.length} payment months</span><strong>{money(ps.reduce((s,p)=>s+Number(p.net_paid_amount),0))}</strong><small>{ts.length.toLocaleString("en-IN")} route records · View details →</small></button>;})}{!visibleVendors.length&&<div className="empty-state">Is company ka transport data abhi upload nahi hua. Monthly Excel file upload karein.</div>}</div></section>}
      <section className="data-card batch-card"><h3><CalendarDays size={17}/> Month-wise MIS & Transport reconciliation</h3><p className="muted-small">Yeh status Supabase database se live fetch hota hai. Import status aur payment confirmation alag cheezein hain.</p><div className="table-scroll"><table><thead><tr><th>Month</th><th>Transport import</th><th>Route records</th><th>Payment summaries</th><th>MIS entries</th><th>MIS total</th><th>MIS paid</th><th>MIS advance</th><th>Vendor matches</th></tr></thead><tbody>{monthReconciliation.map(x=><tr key={x.month}><td><b>{monthLabel(x.month)}</b></td><td><span className={x.importStatus.startsWith("Completed")?"status-paid":x.importStatus==="Failed"?"status-check":"status-check"}>{x.importStatus}</span>{x.batchCount>0&&<small className="muted-small">{x.batchCount} import batch(es)</small>}</td><td>{x.routeCount.toLocaleString("en-IN")}</td><td>{x.paymentCount.toLocaleString("en-IN")}</td><td>{x.misCount.toLocaleString("en-IN")}</td><td>{money(x.misTotal)}</td><td>{money(x.misPaid)}</td><td>{money(x.misAdvance)}</td><td>{x.matchedVendorCount} matched · {x.unmatchedVendorCount} not matched</td></tr>)}</tbody></table>{!monthReconciliation.length&&<p className="empty-state">Is company ke liye abhi Transport ya MIS database mein month-wise record nahi mila.</p>}</div><p className="muted-small">Completed = kam se kam ek successful import batch. Existing data = transport records maujood hain lekin purana import log nahi mila. Not imported = us month ka transport data nahi mila.</p></section>
      <section className="data-card batch-card"><h3><Wallet size={17}/> Existing MIS transactions ({companyMisTransactions.length.toLocaleString("en-IN")})</h3><p className="muted-small">Yeh entries aapke existing MIS ke transactions table se aa rahi hain. Latest 100 entries dikhayi ja rahi hain; month-wise totals upar hain.</p><div className="table-scroll"><table><thead><tr><th>Date</th><th>Party / Vendor</th><th>Type</th><th>Description</th><th>Remarks</th><th>Amount</th></tr></thead><tbody>{[...companyMisTransactions].sort((a,b)=>b.transaction_date.localeCompare(a.transaction_date)).slice(0,100).map(x=><tr key={x.id}><td>{x.transaction_date}</td><td>{x.party_name||"—"}</td><td>{x.transaction_type}</td><td>{x.description||"—"}</td><td>{x.remarks||"—"}</td><td>{money(Number(x.amount||0))}</td></tr>)}</tbody></table>{!companyMisTransactions.length&&<p className="empty-state">Is company ke existing MIS transactions table mein abhi records nahi mile.</p>}</div></section>
      <section className="data-card batch-card"><h3><CalendarDays size={17}/> Import history</h3><div className="table-scroll"><table><thead><tr><th>Date</th><th>File</th><th>Month</th><th>Routes</th><th>Inserted</th><th>Duplicates</th><th>Payments</th><th>Status</th></tr></thead><tbody>{batches.filter(b=>b.company_id===companyId).map(b=><tr key={b.id}><td>{new Date(b.created_at).toLocaleString("en-IN")}</td><td>{b.file_name}</td><td>{monthLabel(b.month_key)}</td><td>{b.route_rows}</td><td>{b.routes_inserted}</td><td>{b.routes_duplicate}</td><td>{b.payments_inserted}</td><td>{b.status}</td></tr>)}</tbody></table>{!batches.some(b=>b.company_id===companyId)&&<p className="empty-state">No transport imports yet.</p>}</div></section>
    </>}
    <footer className="transport-footer"><ShieldCheck size={15}/> Private workspace · Supabase Row Level Security · Staff can view/import; admin controls edits and deletions.</footer>
  </div>;
}
function Kpi({label,value}:{label:string;value:string}){return <div className="transport-kpi"><span>{label}</span><strong>{value}</strong></div>;}
