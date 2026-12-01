import ExcelJS from "exceljs";
import {
  Company,
  MisImportRowDraft,
  MisLedgerPreview,
  PaymentDraft,
  TransportPreview,
  TripDraft,
  WorkbookPreview,
} from "./types";
import {
  companyCodeFromText,
  dateISO,
  keyName,
  keyReg,
  monthKeyFrom,
  num,
  numOrNaN,
  sha256,
  str,
  timeText,
} from "./utils";

const headerKey = (v: unknown) => keyName(str(v));

function headerAliases(raw: string): string {
  const k = headerKey(raw);
  const aliases: Record<string, string> = {
    srno: "srno",
    serialno: "srno",
    sno: "srno",
    tripno: "srno",
    tripid: "tripid",
    tripidentifier: "tripid",
    tripdate: "tripdate",
    date: "tripdate",
    cabno: "vehicle",
    cabnumber: "vehicle",
    cabregistration: "vehicle",
    vehicleno: "vehicle",
    vehiclenumber: "vehicle",
    vehicleregistration: "vehicle",
    registrationno: "vehicle",
    regno: "vehicle",
    vendorname: "vendor",
    vendor: "vendor",
    ownername: "vendor",
    suppliername: "vendor",
    partyname: "vendor",
    drivername: "driver",
    driver: "driver",
    pickupdrop: "direction",
    tripdirection: "direction",
    direction: "direction",
    route: "direction",
    cabtype: "cabtype",
    vehicletype: "cabtype",
    slabrate: "slab",
    tripamount: "slab",
    grossamount: "slab",
    billingamount: "slab",
    amount: "slab",
    rate: "slab",
    tds15: "tds",
    tds15percent: "tds",
    tdsdeducted: "tds",
    tds: "tds",
    netdue: "netdue",
    netdeu: "netdue",
    netpayable: "netdue",
    location: "location",
    landmark: "landmark",
    billingzone: "zone",
    zone: "zone",
    office: "office",
    shift: "shift",
    plannedempcount: "planned",
    plannedemployees: "planned",
    travelledempcount: "travelled",
    travelledemployees: "travelled",
    rowlabels: "rowlabels",
    countoftripid: "tripcount",
    countoftrip: "tripcount",
    countofsrno: "tripcount",
    totaltrips: "tripcount",
    nooftrips: "tripcount",
    trips: "tripcount",
    sumofslabrate: "slabtotal",
    sumoftripamount: "slabtotal",
    sumofgrossamount: "slabtotal",
    sumofamount: "slabtotal",
    totalslab: "slabtotal",
    slabamount: "slabtotal",
    sumoftds15: "tdstotal",
    sumoftds15percent: "tdstotal",
    sumoftds: "tdstotal",
    totaltds: "tdstotal",
    sumofpayableaftertds: "payable",
    payableaftertds: "payable",
    netpayableaftertds: "payable",
    finalpayable: "payable",
    sumofnetdue: "payable",
    sumofnetdeu: "payable",
    sumofnetpayable: "payable",
    totalpayable: "payable",
    payableamount: "payable",
    payabletotal: "payable",
    sumofpayable: "payable",
    sumofnetpayableaftertds: "payable",
    netpayableaftertdsamount: "payable",
    uberpenelty: "penalty",
    uberpenalty: "penalty",
    penalty: "penalty",
    advance: "advance",
    advances: "advance",
    netpaid: "netpaid",
    netpayble: "netpaid",
    status: "status",
    paymentstatus: "status",
    remarks: "status",
    month: "month",
  };
  return aliases[k] || k;
}

type HeaderMatch = {
  row: number;
  map: Record<string, number>;
  rawHeaders: string[];
};

function findTransportHeader(ws: ExcelJS.Worksheet, kind: "route" | "payment"): HeaderMatch | null {
  for (let r = 1; r <= Math.min(ws.rowCount, 25); r++) {
    const map: Record<string, number> = {};
    const rawHeaders: string[] = [];
    ws.getRow(r).eachCell((c, i) => {
      const label = str(c.value);
      const k = headerAliases(label);
      if (k && !map[k]) map[k] = i;
      if (label) rawHeaders.push(label);
    });

    const hasVendorOrDriver = Boolean(map.vendor || map.driver);
    const routeScore =
      Number(Boolean(map.tripdate)) +
      Number(Boolean(map.vehicle)) +
      Number(hasVendorOrDriver) +
      Number(Boolean(map.slab)) +
      Number(Boolean(map.srno || map.tripid));

    const paymentScore =
      Number(Boolean(map.vendor)) +
      Number(Boolean(map.rowlabels)) +
      Number(Boolean(map.tripcount)) +
      Number(Boolean(map.payable || map.netpaid || map.slabtotal));

    if (kind === "route" && routeScore >= 4) return { row: r, map, rawHeaders };
    if (kind === "payment" && paymentScore >= 3) return { row: r, map, rawHeaders };
  }
  return null;
}

function findMisLedgerHeader(ws: ExcelJS.Worksheet): {
  row: number;
  cols: Record<string, number>;
  rawHeaders: string[];
} | null {
  for (let r = 1; r <= Math.min(ws.rowCount, 10); r++) {
    const cols: Record<string, number> = {};
    const rawHeaders: string[] = [];
    ws.getRow(r).eachCell((cell, col) => {
      const label = str(cell.value);
      if (label) {
        cols[label.toLowerCase()] = col;
        rawHeaders.push(label);
      }
    });
    const required = ["txn posted date", "txn amount(inr)", "crdr", "companyhead"];
    if (required.every((req) => cols[req])) {
      return { row: r, cols, rawHeaders };
    }
  }
  return null;
}

function detectMonthFromWorkbook(wb: ExcelJS.Workbook, fileName: string): string {
  for (const ws of wb.worksheets) {
    for (let r = 1; r <= Math.min(ws.rowCount, 8); r++) {
      const vals = (ws.getRow(r).values as unknown[]).map(str);
      const monthCell = vals.find((v) => /month\s+of/i.test(v));
      if (monthCell) {
        const mk = monthKeyFrom(monthCell);
        if (mk) return mk;
      }
    }
  }
  const fileMatch = fileName.match(
    /(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[-_ ]?(\d{2,4})/i
  );
  if (fileMatch) {
    const mk = monthKeyFrom(`${fileMatch[1]}-${fileMatch[2]}`);
    if (mk) return mk;
  }
  for (const ws of wb.worksheets) {
    const mk = monthKeyFrom(ws.name);
    if (mk && /^\d{4}-\d{2}$/.test(mk)) return mk;
  }
  return "";
}

async function parseMisLedgerWorkbook(
  wb: ExcelJS.Workbook,
  file: File,
  companies: Company[]
): Promise<MisLedgerPreview> {
  // Prefer Sheet3 if it matches MIS headers, else first sheet matching MIS headers
  let ws = wb.getWorksheet("Sheet3");
  let header = ws ? findMisLedgerHeader(ws) : null;
  if (!header) {
    for (const s of wb.worksheets) {
      const h = findMisLedgerHeader(s);
      if (h) {
        ws = s;
        header = h;
        break;
      }
    }
  }
  if (!ws || !header) {
    throw new Error("MIS ledger columns (Txn Posted Date, Txn Amount(INR), CrDr, CompanyHEAD) nahi mile.");
  }

  const col = (name: string) => header!.cols[name.toLowerCase()] || 0;
  const rows: MisImportRowDraft[] = [];
  const warnings: string[] = [];
  const sourceCompanies = new Set<string>();
  const monthsFound = new Set<string>();

  for (let r = header.row + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const raw = (name: string) => (col(name) ? row.getCell(col(name)).value : null);

    const company = str(raw("CompanyHEAD"));
    const date = dateISO(raw("Txn Posted Date"));
    const amount = numOrNaN(raw("Txn Amount(INR)"));
    const drcr = str(raw("CrDr")).toLowerCase();

    if (!company && !date && !str(raw("Description")) && !str(raw("Name")) && !str(raw("Txn Amount(INR)"))) {
      continue;
    }
    if (!date || !Number.isFinite(amount) || amount <= 0 || !company || !["dr.", "cr.", "dr", "cr"].includes(drcr)) {
      warnings.push(`${ws.name} Row ${r}: date, positive amount, CompanyHEAD ya CrDr invalid hai (skip hui).`);
      continue;
    }

    const valueDate = dateISO(raw("Value Date"));
    const monthRaw = str(raw("Month"));
    const parsedMonth = monthKeyFrom(raw("Month"), "");
    const monthLabelVal = dateISO(raw("Month")) || parsedMonth || monthRaw || null;
    if (parsedMonth) monthsFound.add(parsedMonth);
    else monthsFound.add(date.slice(0, 7));

    const source = {
      transaction_date: date,
      value_date: valueDate,
      description: str(raw("Description")) || null,
      cheque_no: str(raw("Cheque No.")) || null,
      crdr: str(raw("CrDr")),
      amount,
      remarks: str(raw("Remarks2")) || null,
      source_company: company,
      party_name: str(raw("Name")) || null,
      tax_id: str(raw("EBQPK4275L")) || null,
      month_label: monthLabelVal,
      location: str(raw("Location")) || null,
    };
    const canonical = [ws.name, r, ...Object.values(source)].join("¦");
    rows.push({
      ...source,
      sourceRow: r,
      source_hash: await sha256(canonical),
      transaction_type: drcr.startsWith("dr") ? "paid" : "received",
      source_sheet: ws.name,
      source_file: file.name,
    });
    sourceCompanies.add(company);
  }

  if (!rows.length) {
    throw new Error(`Sheet '${ws.name}' mein koi valid MIS transaction row nahi mili.`);
  }

  const companyMapping: Record<string, string> = {};
  for (const name of sourceCompanies) {
    const code = companyCodeFromText(name, companies);
    if (code) {
      const matched = companies.find((c) => c.code.toUpperCase() === code.toUpperCase());
      if (matched) companyMapping[name] = matched.id;
    }
  }

  const detectedMonth =
    detectMonthFromWorkbook(wb, file.name) || [...monthsFound].sort()[0] || rows[0].transaction_date.slice(0, 7);

  return {
    kind: "mis_ledger",
    fileName: file.name,
    monthKey: detectedMonth,
    detectedSheets: [ws.name],
    detectedHeaders: header.rawHeaders,
    sourceCompanies: [...sourceCompanies].sort(),
    companyMapping,
    rows,
    warnings,
    duplicateCount: 0,
  };
}

export async function parseSmartWorkbook(
  file: File,
  companies: Company[]
): Promise<WorkbookPreview> {
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    throw new Error(".xlsx file nahi hai; sirf .xlsx supported hai.");
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());

  // 1. Check for transport route/payment sheets first
  let routeSheet: ExcelJS.Worksheet | undefined;
  let routeHeader: HeaderMatch | null = null;
  for (const ws of wb.worksheets) {
    const h = findTransportHeader(ws, "route");
    if (h) {
      routeSheet = ws;
      routeHeader = h;
      break;
    }
  }

  let paymentSheet: ExcelJS.Worksheet | undefined;
  let paymentHeader: HeaderMatch | null = null;
  for (const ws of wb.worksheets) {
    const h = findTransportHeader(ws, "payment");
    if (h && (ws !== routeSheet || h.row !== routeHeader?.row)) {
      paymentSheet = ws;
      paymentHeader = h;
      break;
    }
  }

  // 2. If neither route nor payment sheet found, check if it's an MIS ledger workbook
  if (!routeHeader && !paymentHeader) {
    const hasMis = wb.worksheets.some((ws) => findMisLedgerHeader(ws) !== null);
    if (hasMis) {
      return parseMisLedgerWorkbook(wb, file, companies);
    }
    throw new Error(
      "Kisi bhi sheet mein Transport (Date + Cab No + Vendor + Slab / Final Payment) ya MIS Ledger (Txn Posted Date + Txn Amount + CrDr + CompanyHEAD) headers nahi mile."
    );
  }

  const warnings: string[] = [];
  let companyCode = companyCodeFromText(file.name, companies);
  let monthKey = detectMonthFromWorkbook(wb, file.name);
  const detectedSheets: string[] = [];
  const detectedHeaders = new Set<string>();
  if (routeSheet && routeHeader) {
    detectedSheets.push(`${routeSheet.name} (Routes)`);
    routeHeader.rawHeaders.forEach((h) => detectedHeaders.add(h));
  }
  if (paymentSheet && paymentHeader) {
    detectedSheets.push(`${paymentSheet.name} (Payments)`);
    paymentHeader.rawHeaders.forEach((h) => detectedHeaders.add(h));
  }

  // Extract Final Payment first so Route rows can link vehicle registration -> canonical Final Payment vendor
  const paymentMap = new Map<string, PaymentDraft>();
  const vehicleToPaymentVendor = new Map<string, { vendor_name: string; vendor_key: string }>();
  const conflictingVehicleOwners = new Set<string>();

  const addPayment = (item: PaymentDraft) => {
    const prev = paymentMap.get(item.vendor_key);
    if (!prev) {
      paymentMap.set(item.vendor_key, { ...item });
    } else {
      prev.trip_count += item.trip_count;
      prev.slab_amount += item.slab_amount;
      prev.tds_amount += item.tds_amount;
      prev.payable_after_tds += item.payable_after_tds;
      prev.penalty_amount += item.penalty_amount;
      prev.advance_amount += item.advance_amount;
      prev.net_paid_amount += item.net_paid_amount;
      prev.actual_paid_amount += item.actual_paid_amount;
      prev.pending_amount += item.pending_amount;
      if (prev.payment_status !== item.payment_status) {
        prev.payment_status = "Mixed / Review";
      }
    }
  };

  if (paymentSheet && paymentHeader) {
    const pm = paymentHeader.map;
    const pc = (k: string) => pm[k] || 0;
    const vendorColumn = pc("vendor");
    const rowLabelColumn = pc("rowlabels");
    const tripCountColumn = pc("tripcount");
    let lastVendorName = "";

    for (let r = paymentHeader.row + 1; r <= paymentSheet.rowCount; r++) {
      const row = paymentSheet.getRow(r);
      const rawName = vendorColumn ? str(row.getCell(vendorColumn).value) : "";
      const rowLabel = rowLabelColumn ? str(row.getCell(rowLabelColumn).value) : "";
      const count = tripCountColumn ? num(row.getCell(tripCountColumn).value) : 0;

      if (/grand\s*total|^total$/i.test(rawName) || /grand\s*total|^total$/i.test(rowLabel)) continue;

      if (rawName) lastVendorName = rawName;
      const name = rawName || (rowLabel && count > 0 ? lastVendorName : "");
      if (!name || count <= 0) continue;
      // If a Row Labels column exists and is explicitly blank on a subtotal row, skip only if vendor was also repeated
      if (rowLabelColumn && !rowLabel && !rawName) continue;

      const k = keyName(name);
      if (!k) continue;

      const regKey = keyReg(rowLabel);
      if (regKey && regKey.length >= 6) {
        const existingOwner = vehicleToPaymentVendor.get(regKey);
        if (!existingOwner) {
          vehicleToPaymentVendor.set(regKey, { vendor_name: name, vendor_key: k });
        } else if (existingOwner.vendor_key !== k) {
          conflictingVehicleOwners.add(regKey);
        }
      }

      const col10Text = str(row.getCell(10).value);
      const safeCol10Status = /^(paid|unpaid|pending|self\s*claimed|hold|cancel)$/i.test(col10Text) ? col10Text : "";
      const status = pc("status") ? str(row.getCell(pc("status")).value) : safeCol10Status;

      const slabAmt = pc("slabtotal") ? num(row.getCell(pc("slabtotal")).value) : 0;
      const tdsAmt = pc("tdstotal") ? num(row.getCell(pc("tdstotal")).value) : 0;
      const payableRaw = pc("payable") ? num(row.getCell(pc("payable")).value) : 0;
      const netPaid = pc("netpaid") ? num(row.getCell(pc("netpaid")).value) : 0;
      const payable = payableRaw > 0 ? payableRaw : slabAmt > 0 ? Math.max(0, slabAmt - tdsAmt) : netPaid > 0 ? netPaid : 0;
      const paid = status.toLowerCase() === "paid";

      addPayment({
        vendor_name: name,
        vendor_key: k,
        trip_count: count,
        slab_amount: slabAmt,
        tds_amount: tdsAmt,
        payable_after_tds: payable,
        penalty_amount: pc("penalty") ? num(row.getCell(pc("penalty")).value) : 0,
        advance_amount: pc("advance") ? num(row.getCell(pc("advance")).value) : 0,
        net_paid_amount: netPaid,
        actual_paid_amount: paid ? (netPaid || payable) : 0,
        pending_amount: paid ? 0 : payable || netPaid,
        payment_status: paid ? "Paid" : status || "Unconfirmed",
      });
    }
  }

  for (const regKey of conflictingVehicleOwners) {
    vehicleToPaymentVendor.delete(regKey);
  }

  // Extract route trips if route sheet is present
  const rawTrips: TripDraft[] = [];
  if (routeSheet && routeHeader) {
    const rh = routeHeader.map;
    const rc = (k: string) => rh[k] || 0;
    let vehicleVendorOverrides = 0;

    for (let r = routeHeader.row + 1; r <= routeSheet.rowCount; r++) {
      const row = routeSheet.getRow(r);
      const raw = (k: string) => (rc(k) ? row.getCell(rc(k)).value : null);

      const vendorColVal = str(raw("vendor"));
      const driverColVal = str(raw("driver"));
      const rawVendorName = vendorColVal || driverColVal;
      const date = dateISO(raw("tripdate"));
      const srno = str(raw("srno"));
      const rawTrip = str(raw("tripid"));
      const tripId = rawTrip || (srno ? `SS-${srno}` : "");
      const vehicle = str(raw("vehicle"));
      const officeVal = str(raw("office"));

      if (!companyCode && officeVal) {
        companyCode = companyCodeFromText(officeVal, companies);
      }

      if (!rawVendorName && !date && !vehicle) continue;
      if (!rawVendorName || !date || !tripId) {
        warnings.push(`${routeSheet.name} row ${r}: vendor/driver, date ya trip/serial number missing; row skip hui.`);
        continue;
      }

      const mk = monthKey || date.slice(0, 7);
      if (!monthKey) monthKey = mk;

      // Match vehicle registration to Final Payment vendor first to handle spelling variants
      const regKey = keyReg(vehicle);
      const regVendor = regKey ? vehicleToPaymentVendor.get(regKey) : undefined;
      const resolvedVendorKey = regVendor ? regVendor.vendor_key : keyName(rawVendorName);
      if (regVendor && regVendor.vendor_key !== keyName(rawVendorName)) {
        vehicleVendorOverrides++;
      }

      rawTrips.push({
        vendor_key: resolvedVendorKey,
        month_key: mk,
        trip_date: date,
        trip_id: tripId,
        office: officeVal || null,
        trip_direction: str(raw("direction")) || null,
        shift: timeText(raw("shift")),
        cab_type: str(raw("cabtype")) || null,
        landmark: str(raw("landmark")) || null,
        billing_zone: str(raw("zone")) || null,
        slab_rate: num(raw("slab")),
        tds_amount: num(raw("tds")),
        vehicle_registration: vehicle || null,
        vendor_name: regVendor ? regVendor.vendor_name : rawVendorName,
        driver_name: driverColVal || (vendorColVal ? null : rawVendorName),
        planned_emp_count: rc("planned") ? Math.round(num(raw("planned"))) : null,
        travelled_emp_count: rc("travelled") ? Math.round(num(raw("travelled"))) : null,
        source_file: file.name,
        source_row: r,
      });
    }

    if (vehicleVendorOverrides > 0) {
      warnings.push(
        `${vehicleVendorOverrides} route rows vehicle registration ke zariye Final Payment vendor spelling se match ki gayi.`
      );
    }
  }

  if (!rawTrips.length && !paymentMap.size) {
    throw new Error("Workbook mein koi valid trip row ya payment summary row nahi mili.");
  }

  if (!monthKey && rawTrips.length) {
    monthKey = rawTrips[0].month_key;
  }
  if (!monthKey) {
    warnings.push("Month automatically detect nahi hua; kripya import se pehle month check karein.");
  }

  if (rawTrips.length) {
    const routeMonths = [...new Set(rawTrips.map((t) => t.trip_date?.slice(0, 7)).filter(Boolean))];
    if (monthKey && routeMonths.some((m) => m !== monthKey)) {
      warnings.push(
        `File month ${monthKey} hai, route dates mein ${routeMonths.join(", ")} mile. Import se pehle verify karein.`
      );
    }
  }

  // Deduplicate trip IDs inside the workbook
  const uniqueTripsMap = new Map<string, TripDraft>();
  let duplicateTripsInsideFile = 0;
  for (const t of rawTrips) {
    const k = `${t.month_key}|${keyName(t.trip_id)}`;
    const old = uniqueTripsMap.get(k);
    if (!old) {
      uniqueTripsMap.set(k, t);
    } else {
      duplicateTripsInsideFile++;
      if (
        old.vendor_key !== t.vendor_key ||
        keyReg(old.vehicle_registration || "") !== keyReg(t.vehicle_registration || "") ||
        Number(old.slab_rate || 0) !== Number(t.slab_rate || 0)
      ) {
        warnings.push(`Trip ${t.trip_id} duplicate hai aur details conflict karti hain; pehli row rakhi gayi.`);
      }
    }
  }
  if (duplicateTripsInsideFile) {
    warnings.push(`${duplicateTripsInsideFile} duplicate trip rows workbook preview se hata di gayi.`);
  }
  const finalTrips = [...uniqueTripsMap.values()];

  // If no Final Payment sheet existed, derive vendor payable summaries safely from route rows
  if (!paymentMap.size && finalTrips.length) {
    const byVendor = new Map<string, PaymentDraft>();
    for (const t of finalTrips) {
      const k = t.vendor_key;
      let p = byVendor.get(k);
      if (!p) {
        p = {
          vendor_name: t.vendor_name || "Unknown",
          vendor_key: k,
          trip_count: 0,
          slab_amount: 0,
          tds_amount: 0,
          payable_after_tds: 0,
          penalty_amount: 0,
          advance_amount: 0,
          net_paid_amount: 0,
          actual_paid_amount: 0,
          pending_amount: 0,
          payment_status: "Unconfirmed",
        };
        byVendor.set(k, p);
      }
      p.trip_count++;
      p.slab_amount += Number(t.slab_rate || 0);
      p.tds_amount += Number(t.tds_amount || 0);
      p.payable_after_tds += Math.max(0, Number(t.slab_rate || 0) - Number(t.tds_amount || 0));
      p.pending_amount = p.payable_after_tds;
    }
    byVendor.forEach(addPayment);
    warnings.push(
      "Separate payment summary sheet detect nahi hui. Vendor payable summaries route rows se calculate ki gayi hain."
    );
  }

  if (finalTrips.length && paymentMap.size) {
    const paymentTripTotal = [...paymentMap.values()].reduce((a, p) => a + p.trip_count, 0);
    const paymentSlabTotal = [...paymentMap.values()].reduce((a, p) => a + p.slab_amount, 0);
    const routeSlabTotal = finalTrips.reduce((a, t) => a + Number(t.slab_rate || 0), 0);
    if (paymentTripTotal !== finalTrips.length) {
      warnings.push(
        `Payment summary trip count (${paymentTripTotal}) aur route trips (${finalTrips.length}) match nahi karte.`
      );
    }
    if (paymentSlabTotal > 0 && Math.abs(paymentSlabTotal - routeSlabTotal) > 1) {
      warnings.push(
        `Payment slab total (${paymentSlabTotal.toFixed(2)}) aur route slab total (${routeSlabTotal.toFixed(2)}) match nahi karte.`
      );
    }
  }

  if (!companyCode) {
    warnings.push("Company filename/sheet se automatically identify nahi hui; import se pehle company select karein.");
  }

  return {
    kind: "transport",
    fileName: file.name,
    monthKey,
    detectedSheets,
    detectedHeaders: [...detectedHeaders],
    companyCode,
    companyId: "",
    payments: [...paymentMap.values()],
    trips: finalTrips,
    warnings,
  };
}
