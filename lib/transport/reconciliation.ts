import {
  Company,
  CompanyDashboardData,
  CompanyMonthSummary,
  ImportBatch,
  MatchedMisTransaction,
  MisTransaction,
  MonthlyPayment,
  PaymentAllocationOverride,
  ReconciliationStatus,
  Trip,
  Vendor,
  VendorMonthReconciliation,
  VendorProfileData,
} from "./types";
import {
  extractLast4Digits,
  extractMonthMention,
  extractReference,
  keyName,
  keyReg,
  monthKeyFrom,
  monthsDiff,
  norm,
  significantTokens,
} from "./utils";

const TOLERANCE = 5;

type VendorIndex = {
  vendor: Vendor;
  tokens: string[];
  vehicles: Set<string>;
  last4Set: Set<string>;
  drivers: { name: string; key: string }[];
  months: Set<string>;
  monthPayables: Map<string, { payableAfterTds: number; netPayable: number }>;
};

function isAdvanceTx(tx: MisTransaction): boolean {
  if (tx.transaction_type === "advance") return true;
  const text = `${tx.description || ""} ${tx.remarks || ""}`;
  return /\badvance\b|\badv\b/i.test(text);
}

function isPaidOutflowTx(tx: MisTransaction): boolean {
  if (isAdvanceTx(tx)) return false;
  if (tx.transaction_type === "paid") return true;
  if (tx.transaction_type === "received" || tx.transaction_type === "balance") return false;
  return /^dr/i.test(tx.crdr || "");
}

function isCreditTx(tx: MisTransaction): boolean {
  if (tx.transaction_type === "received") return true;
  if (tx.transaction_type === "paid" || tx.transaction_type === "advance" || tx.transaction_type === "balance") return false;
  return /^cr/i.test(tx.crdr || "");
}

function looksTransportRelated(tx: MisTransaction): boolean {
  const text = `${tx.party_name || ""} ${tx.description || ""} ${tx.remarks || ""}`;
  return /\b(cab|taxi|trip|route|vendor|driver|transport|slab|vehicle|fleet|travel|travels|diesel|toll)\b/i.test(text) ||
    /\b[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{3,4}\b/i.test(text);
}

function tokensMatch(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) return false;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const longerSet = new Set(longer);
  const overlap = shorter.filter((t) => longerSet.has(t));
  if (overlap.length !== shorter.length) return false;
  return overlap.length >= 2 || overlap.some((t) => t.length >= 4);
}

function findSplitMatchSubset(
  amounts: { idx: number; amount: number }[],
  target: number
): number[] | null {
  if (target <= TOLERANCE || amounts.length < 2) return null;
  const pool = amounts.slice(0, 12);
  let matched: number[] | null = null;
  let matchCount = 0;

  const dfs = (start: number, sum: number, chosen: number[]) => {
    if (matchCount > 1) return;
    if (chosen.length >= 2 && Math.abs(sum - target) <= TOLERANCE) {
      matched = [...chosen];
      matchCount++;
      return;
    }
    if (sum > target + TOLERANCE || chosen.length >= 5) return;
    for (let i = start; i < pool.length; i++) {
      chosen.push(pool[i].idx);
      dfs(i + 1, sum + pool[i].amount, chosen);
      chosen.pop();
    }
  };
  dfs(0, 0, []);
  return matchCount === 1 ? matched : null;
}

export function reconcileCompanyTransport(params: {
  company: Company;
  vendors: Vendor[];
  payments: MonthlyPayment[];
  trips: Trip[];
  misTransactions: MisTransaction[];
  batches: ImportBatch[];
  allocationOverrides: PaymentAllocationOverride[];
}): CompanyDashboardData {
  const { company, allocationOverrides } = params;
  const companyId = company.id;

  const companyVendors = params.vendors.filter((v) => v.company_id === companyId);
  const companyPayments = params.payments.filter((p) => p.company_id === companyId);
  const companyTrips = params.trips.filter((t) => t.company_id === companyId);
  const companyMis = params.misTransactions.filter((x) => x.company_id === companyId);
  const companyBatches = params.batches.filter((b) => b.company_id === companyId);

  const overrideMap = new Map<string, PaymentAllocationOverride>();
  for (const ov of allocationOverrides) {
    if (ov.company_id === companyId) {
      overrideMap.set(ov.transaction_id, ov);
    }
  }

  // Build vendor indexes
  const vendorIndexMap = new Map<string, VendorIndex>();
  const last4Owners = new Map<string, Set<string>>();

  for (const v of companyVendors) {
    const vehicles = new Set<string>();
    const last4Set = new Set<string>();
    if (v.vehicle_registration) {
      const reg = keyReg(v.vehicle_registration);
      if (reg) {
        vehicles.add(reg);
        const l4 = extractLast4Digits(reg);
        if (l4) last4Set.add(l4);
      }
    }
    const driversMap = new Map<string, string>();
    if (v.driver_name && norm(v.driver_name)) {
      driversMap.set(keyName(v.driver_name), norm(v.driver_name));
    }
    vendorIndexMap.set(v.id, {
      vendor: v,
      tokens: significantTokens(v.vendor_name),
      vehicles,
      last4Set,
      drivers: [...driversMap.entries()].map(([key, name]) => ({ key, name })),
      months: new Set<string>(),
      monthPayables: new Map(),
    });
  }

  for (const t of companyTrips) {
    if (!t.vendor_id) continue;
    const idx = vendorIndexMap.get(t.vendor_id);
    if (!idx) continue;
    if (t.month_key) idx.months.add(t.month_key);
    if (t.vehicle_registration) {
      const reg = keyReg(t.vehicle_registration);
      if (reg) {
        idx.vehicles.add(reg);
        const l4 = extractLast4Digits(reg);
        if (l4) idx.last4Set.add(l4);
      }
    }
    if (t.driver_name && norm(t.driver_name)) {
      const dk = keyName(t.driver_name);
      if (dk && dk !== idx.vendor.vendor_key && !idx.drivers.some((d) => d.key === dk)) {
        idx.drivers.push({ key: dk, name: norm(t.driver_name) });
      }
    }
  }

  for (const p of companyPayments) {
    const idx = vendorIndexMap.get(p.vendor_id);
    if (!idx) continue;
    idx.months.add(p.month_key);
    const netTarget =
      Number(p.net_paid_amount) > 0
        ? Number(p.net_paid_amount)
        : Math.max(0, Number(p.payable_after_tds) - Number(p.penalty_amount) - Number(p.advance_amount));
    idx.monthPayables.set(p.month_key, {
      payableAfterTds: Number(p.payable_after_tds),
      netPayable: netTarget,
    });
  }

  // Derive route-based payable target for months that only have trips (no Final Payment row)
  for (const idx of vendorIndexMap.values()) {
    for (const mk of idx.months) {
      if (!idx.monthPayables.has(mk)) {
        const mTrips = companyTrips.filter((t) => t.vendor_id === idx.vendor.id && t.month_key === mk);
        const slab = mTrips.reduce((s, t) => s + Number(t.slab_rate || 0), 0);
        const tds = mTrips.reduce((s, t) => s + Number(t.tds_amount || 0), 0);
        const payable = Math.max(0, slab - tds);
        idx.monthPayables.set(mk, { payableAfterTds: payable, netPayable: payable });
      }
    }
    for (const l4 of idx.last4Set) {
      const set = last4Owners.get(l4) || new Set<string>();
      set.add(idx.vendor.id);
      last4Owners.set(l4, set);
    }
  }

  // Step 1: Match each MIS transaction to a vendor
  type PreliminaryMatch = {
    tx: MisTransaction;
    vendorId: string | null;
    candidateVendorIds: string[];
    method: string;
    reason: string;
    isAdvance: boolean;
    isPaidOutflow: boolean;
    isCredit: boolean;
    override?: PaymentAllocationOverride;
  };

  const preliminary: PreliminaryMatch[] = companyMis.map((tx) => {
    const isAdvance = isAdvanceTx(tx);
    const isPaidOutflow = isPaidOutflowTx(tx);
    const isCredit = isCreditTx(tx);
    const ov = overrideMap.get(tx.id);

    if (ov) {
      if (ov.allocation_status === "ignored") {
        return {
          tx,
          vendorId: null,
          candidateVendorIds: [],
          method: "Admin Ignored",
          reason: ov.notes || "Admin ne is entry ko non-transport / ignored mark kiya hai",
          isAdvance,
          isPaidOutflow,
          isCredit,
          override: ov,
        };
      }
      if (ov.vendor_id && vendorIndexMap.has(ov.vendor_id)) {
        return {
          tx,
          vendorId: ov.vendor_id,
          candidateVendorIds: [ov.vendor_id],
          method: "Admin Verified",
          reason: ov.notes || "Admin allocation override applied",
          isAdvance,
          isPaidOutflow,
          isCredit,
          override: ov,
        };
      }
    }

    const partyKey = keyName(tx.party_name || "");
    const partyTokens = significantTokens(tx.party_name || "");
    const haystackRaw = `${tx.party_name || ""} ${tx.description || ""} ${tx.remarks || ""}`;
    const haystackKey = keyName(haystackRaw);
    const haystackUpper = keyReg(haystackRaw);
    const last4Matches = haystackRaw.match(/(?:^|[^0-9])(\d{4})(?=[^0-9]|$)/g) || [];
    const last4Tokens = [
      ...new Set(
        last4Matches
          .map((m) => m.replace(/[^0-9]/g, ""))
          .filter((d) => d.length === 4 && !(Number(d) >= 2020 && Number(d) <= 2035))
      ),
    ];

    const scored: { vendorId: string; score: number; method: string; reason: string }[] = [];

    for (const idx of vendorIndexMap.values()) {
      let bestScore = 0;
      let method = "";
      let reason = "";

      if (partyKey && partyKey === idx.vendor.vendor_key) {
        bestScore = 100;
        method = "Exact Party Name";
        reason = `Party "${tx.party_name}" exact vendor name se match hui`;
      }

      for (const reg of idx.vehicles) {
        if (reg.length >= 6 && haystackUpper.includes(reg)) {
          if (95 > bestScore) {
            bestScore = 95;
            method = "Vehicle Number";
            reason = `Full vehicle registration ${reg} remarks/description mein mili`;
          }
          break;
        }
      }

      if (bestScore < 90 && (partyTokens.length || partyKey.length >= 5)) {
        if (tokensMatch(partyTokens, idx.tokens)) {
          bestScore = 80;
          method = "Vendor Name Tokens";
          reason = `Party "${tx.party_name}" vendor tokens se match hui`;
        } else if (
          partyKey.length >= 5 &&
          (idx.vendor.vendor_key.includes(partyKey) || partyKey.includes(idx.vendor.vendor_key))
        ) {
          bestScore = 76;
          method = "Partial Party Name";
          reason = `Party "${tx.party_name}" vendor name se match hui`;
        }
      }

      if (bestScore < 75 && idx.vendor.vendor_key.length >= 5 && haystackKey.includes(idx.vendor.vendor_key)) {
        bestScore = 72;
        method = "Description/Remarks Name";
        reason = `Vendor name description/remarks mein mila`;
      }

      if (bestScore < 70) {
        for (const d of idx.drivers) {
          if (d.key.length >= 5 && (partyKey === d.key || haystackKey.includes(d.key))) {
            bestScore = 68;
            method = "Driver Name";
            reason = `Driver "${d.name}" description/party se match hua`;
            break;
          }
        }
      }

      if (bestScore < 65) {
        for (const l4 of last4Tokens) {
          if (idx.last4Set.has(l4)) {
            const owners = last4Owners.get(l4);
            if (owners && owners.size === 1) {
              bestScore = 64;
              method = "Cab Last-4 Digits";
              reason = `Unique cab digits ${l4} remarks/description mein mile`;
            } else {
              bestScore = 50;
              method = "Ambiguous Cab Digits";
              reason = `Cab digits ${l4} multiple vendors ke paas hain`;
            }
            break;
          }
        }
      }

      if (bestScore > 0) {
        scored.push({ vendorId: idx.vendor.id, score: bestScore, method, reason });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored[0];
    const second = scored[1];

    if (top && top.score >= 60) {
      if (!second || top.score - second.score >= 15) {
        return {
          tx,
          vendorId: top.vendorId,
          candidateVendorIds: [top.vendorId],
          method: top.method,
          reason: top.reason,
          isAdvance,
          isPaidOutflow,
          isCredit,
        };
      }
      // Ambiguous close tie between vendors -> do not guess
      const tied = scored.filter((s) => top.score - s.score < 15).map((s) => s.vendorId);
      return {
        tx,
        vendorId: null,
        candidateVendorIds: tied,
        method: "Ambiguous Vendor Match",
        reason: `Multiple vendors match karte hain (${tied.map((id) => vendorIndexMap.get(id)?.vendor.vendor_name).filter(Boolean).join(", ")}); review required`,
        isAdvance,
        isPaidOutflow,
        isCredit,
      };
    }

    // Check if an ambiguous 4-digit cab or transport-looking entry or exact amount matches any vendor
    const candidates = scored.map((s) => s.vendorId);
    if (!candidates.length && (isPaidOutflow || isAdvance) && looksTransportRelated(tx)) {
      const amountMatches: string[] = [];
      for (const idx of vendorIndexMap.values()) {
        for (const mp of idx.monthPayables.values()) {
          if (
            Math.abs(mp.netPayable - Number(tx.amount)) <= TOLERANCE ||
            Math.abs(mp.payableAfterTds - Number(tx.amount)) <= TOLERANCE
          ) {
            amountMatches.push(idx.vendor.id);
            break;
          }
        }
      }
      if (amountMatches.length) {
        return {
          tx,
          vendorId: null,
          candidateVendorIds: amountMatches,
          method: "Amount + Transport Hint",
          reason: "Transport entry lagti hai aur amount vendor payable se match karta hai, par vendor name confirm nahi",
          isAdvance,
          isPaidOutflow,
          isCredit,
        };
      }
      return {
        tx,
        vendorId: null,
        candidateVendorIds: [],
        method: "Unmatched Transport Entry",
        reason: "Transport-related text mila, lekin company ke kisi vendor se confident match nahi hua",
        isAdvance,
        isPaidOutflow,
        isCredit,
      };
    }

    if (candidates.length) {
      return {
        tx,
        vendorId: null,
        candidateVendorIds: candidates,
        method: "Ambiguous Cab/Name",
        reason: top?.reason || "Vendor match uncertain hai; review required",
        isAdvance,
        isPaidOutflow,
        isCredit,
      };
    }

    return {
      tx,
      vendorId: null,
      candidateVendorIds: [],
      method: "Unmatched",
      reason: "Vendor/cab match nahi mila (non-transport ya unmapped party)",
      isAdvance,
      isPaidOutflow,
      isCredit,
    };
  });

  // Step 2: Allocate matched vendor transactions to correct payable month
  const matchedResults: MatchedMisTransaction[] = preliminary.map((item) => {
    const reference = extractReference(item.tx);
    if (item.override?.allocation_status === "ignored") {
      return {
        tx: item.tx,
        vendorId: null,
        vendorName: null,
        candidateVendorIds: [],
        matchedMonth: null,
        candidateMonths: [],
        matchingStatus: "Ignored",
        matchMethod: item.method,
        matchReason: item.reason,
        isAdvance: item.isAdvance,
        isPaidOutflow: item.isPaidOutflow,
        isCredit: item.isCredit,
        reference,
      };
    }

    if (!item.vendorId) {
      const needsReview =
        item.candidateVendorIds.length > 0 ||
        item.method === "Unmatched Transport Entry";
      return {
        tx: item.tx,
        vendorId: null,
        vendorName: null,
        candidateVendorIds: item.candidateVendorIds,
        matchedMonth: null,
        candidateMonths: [],
        matchingStatus: needsReview ? "Allocation Review Required" : "Unmatched",
        matchMethod: item.method,
        matchReason: item.reason,
        isAdvance: item.isAdvance,
        isPaidOutflow: item.isPaidOutflow,
        isCredit: item.isCredit,
        reference,
      };
    }

    const vIdx = vendorIndexMap.get(item.vendorId)!;
    const vendorName = vIdx.vendor.vendor_name;
    const sortedVendorMonths = [...vIdx.months].sort().reverse();
    const txMonth = (item.tx.transaction_date || "").slice(0, 7);

    // Override with explicit month
    if (item.override?.month_key) {
      return {
        tx: item.tx,
        vendorId: item.vendorId,
        vendorName,
        candidateVendorIds: [item.vendorId],
        matchedMonth: item.override.month_key,
        candidateMonths: [item.override.month_key],
        matchingStatus: "Admin Verified",
        matchMethod: "Admin Verified",
        matchReason: item.override.notes || `Admin allocated to ${item.override.month_key}`,
        isAdvance: item.isAdvance,
        isPaidOutflow: item.isPaidOutflow,
        isCredit: item.isCredit,
        reference,
      };
    }

    // Evidence 1: Explicit month_label column
    if (item.tx.month_label) {
      const parsedLabel = monthKeyFrom(item.tx.month_label, "");
      if (parsedLabel && /^\d{4}-\d{2}$/.test(parsedLabel)) {
        return {
          tx: item.tx,
          vendorId: item.vendorId,
          vendorName,
          candidateVendorIds: [item.vendorId],
          matchedMonth: parsedLabel,
          candidateMonths: [parsedLabel],
          matchingStatus: "Matched",
          matchMethod: `${item.method} + Month Col`,
          matchReason: `${item.reason}; Month column (${parsedLabel}) se allocate hua`,
          isAdvance: item.isAdvance,
          isPaidOutflow: item.isPaidOutflow,
          isCredit: item.isCredit,
          reference,
        };
      }
    }

    // Evidence 2: Explicit month mention in description / remarks
    const mention = extractMonthMention(
      `${item.tx.description || ""} ${item.tx.remarks || ""}`,
      item.tx.transaction_date
    );
    if (mention.exactMonthKey) {
      return {
        tx: item.tx,
        vendorId: item.vendorId,
        vendorName,
        candidateVendorIds: [item.vendorId],
        matchedMonth: mention.exactMonthKey,
        candidateMonths: [mention.exactMonthKey],
        matchingStatus: "Matched",
        matchMethod: `${item.method} + Text Month`,
        matchReason: `${item.reason}; ${mention.evidence}`,
        isAdvance: item.isAdvance,
        isPaidOutflow: item.isPaidOutflow,
        isCredit: item.isCredit,
        reference,
      };
    }
    if (mention.monthNumberOnly) {
      const mmStr = String(mention.monthNumberOnly).padStart(2, "0");
      const matchingVendorMonths = sortedVendorMonths.filter((m) => m.endsWith(`-${mmStr}`));
      if (matchingVendorMonths.length === 1) {
        return {
          tx: item.tx,
          vendorId: item.vendorId,
          vendorName,
          candidateVendorIds: [item.vendorId],
          matchedMonth: matchingVendorMonths[0],
          candidateMonths: matchingVendorMonths,
          matchingStatus: "Matched",
          matchMethod: `${item.method} + Month Name`,
          matchReason: `${item.reason}; ${mention.evidence}`,
          isAdvance: item.isAdvance,
          isPaidOutflow: item.isPaidOutflow,
          isCredit: item.isCredit,
          reference,
        };
      }
      if (matchingVendorMonths.length > 1) {
        return {
          tx: item.tx,
          vendorId: item.vendorId,
          vendorName,
          candidateVendorIds: [item.vendorId],
          matchedMonth: null,
          candidateMonths: matchingVendorMonths,
          matchingStatus: "Allocation Review Required",
          matchMethod: item.method,
          matchReason: `${mention.evidence} multiple years mein match hua (${matchingVendorMonths.join(", ")}); year confirm karein`,
          isAdvance: item.isAdvance,
          isPaidOutflow: item.isPaidOutflow,
          isCredit: item.isCredit,
          reference,
        };
      }
    }

    // Plausible billing months around transaction date (paid in month m, m+1, m+2, or m+3)
    const plausibleMonths = sortedVendorMonths.filter((m) => {
      const diff = monthsDiff(txMonth, m);
      return diff >= 0 && diff <= 3;
    });

    // Evidence 3: Exact single-month payable/net_paid match
    if (item.isPaidOutflow && plausibleMonths.length > 0) {
      const exactAmountMonths = plausibleMonths.filter((m) => {
        const mp = vIdx.monthPayables.get(m);
        if (!mp) return false;
        return (
          (mp.netPayable > 0 && Math.abs(mp.netPayable - Number(item.tx.amount)) <= TOLERANCE) ||
          (mp.payableAfterTds > 0 && Math.abs(mp.payableAfterTds - Number(item.tx.amount)) <= TOLERANCE)
        );
      });
      if (exactAmountMonths.length === 1) {
        return {
          tx: item.tx,
          vendorId: item.vendorId,
          vendorName,
          candidateVendorIds: [item.vendorId],
          matchedMonth: exactAmountMonths[0],
          candidateMonths: plausibleMonths,
          matchingStatus: "Matched",
          matchMethod: `${item.method} + Exact Amount`,
          matchReason: `${item.reason}; amount ${exactAmountMonths[0]} ke payable se match hua`,
          isAdvance: item.isAdvance,
          isPaidOutflow: item.isPaidOutflow,
          isCredit: item.isCredit,
          reference,
        };
      }
    }

    // Evidence 4: Single active billing month in immediate settlement window (same or previous month)
    const immediateWindow = sortedVendorMonths.filter((m) => {
      const diff = monthsDiff(txMonth, m);
      return diff >= 0 && diff <= 1;
    });
    const olderMonths = sortedVendorMonths.filter((m) => monthsDiff(txMonth, m) > 1);
    if (immediateWindow.length === 1 && olderMonths.length === 0) {
      const onlyMonth = immediateWindow[0];
      const mp = vIdx.monthPayables.get(onlyMonth);
      const maxExpected = mp ? Math.max(mp.payableAfterTds, mp.netPayable) : 0;
      if (!maxExpected || Number(item.tx.amount) <= maxExpected + TOLERANCE) {
        return {
          tx: item.tx,
          vendorId: item.vendorId,
          vendorName,
          candidateVendorIds: [item.vendorId],
          matchedMonth: onlyMonth,
          candidateMonths: immediateWindow,
          matchingStatus: "Matched",
          matchMethod: `${item.method} + Settlement Window`,
          matchReason: `${item.reason}; single active billing month (${onlyMonth}) mein allocate hua`,
          isAdvance: item.isAdvance,
          isPaidOutflow: item.isPaidOutflow,
          isCredit: item.isCredit,
          reference,
        };
      }
    }

    // Leave for second-pass split-payment matching or mark Review Required
    return {
      tx: item.tx,
      vendorId: item.vendorId,
      vendorName,
      candidateVendorIds: [item.vendorId],
      matchedMonth: null,
      candidateMonths: plausibleMonths.length ? plausibleMonths : sortedVendorMonths,
      matchingStatus: "Allocation Review Required",
      matchMethod: item.method,
      matchReason: sortedVendorMonths.length
        ? `${item.reason}; payable month uncertain hai (${(plausibleMonths.length ? plausibleMonths : sortedVendorMonths).join(", ")}) — review required`
        : `${item.reason}; is vendor ke liye koi Excel payable month record nahi mila`,
      isAdvance: item.isAdvance,
      isPaidOutflow: item.isPaidOutflow,
      isCredit: item.isCredit,
      reference,
    };
  });

  // Step 2b: Multi-transaction split-payment matching per vendor
  // If multiple unallocated paid outflows for the same vendor sum cleanly to a single open month's remaining payable, allocate them!
  for (const vIdx of vendorIndexMap.values()) {
    const vendorUnallocated = matchedResults
      .map((m, idx) => ({ m, idx }))
      .filter(
        ({ m }) =>
          m.vendorId === vIdx.vendor.id &&
          m.matchingStatus === "Allocation Review Required" &&
          m.isPaidOutflow &&
          !m.matchedMonth
      );
    if (vendorUnallocated.length < 2) continue;

    // Group already-allocated paid amounts per month
    const alreadyPaidByMonth = new Map<string, number>();
    for (const m of matchedResults) {
      if (m.vendorId === vIdx.vendor.id && m.matchedMonth && m.isPaidOutflow) {
        alreadyPaidByMonth.set(m.matchedMonth, (alreadyPaidByMonth.get(m.matchedMonth) || 0) + Number(m.tx.amount));
      }
    }

    const sortedMonths = [...vIdx.months].sort();
    for (const mk of sortedMonths) {
      const mp = vIdx.monthPayables.get(mk);
      if (!mp || mp.netPayable <= 0) continue;
      const remaining = Math.max(0, mp.netPayable - (alreadyPaidByMonth.get(mk) || 0));
      if (remaining <= TOLERANCE) continue;

      const eligible = vendorUnallocated.filter(({ m }) => {
        if (m.matchedMonth) return false;
        const diff = monthsDiff((m.tx.transaction_date || "").slice(0, 7), mk);
        return diff >= 0 && diff <= 3;
      });
      if (eligible.length < 2) continue;

      const subset = findSplitMatchSubset(
        eligible.map((e) => ({ idx: e.idx, amount: Number(e.m.tx.amount) })),
        remaining
      );
      if (subset && subset.length >= 2) {
        for (const rIdx of subset) {
          matchedResults[rIdx].matchedMonth = mk;
          matchedResults[rIdx].matchingStatus = "Matched";
          matchedResults[rIdx].matchMethod = `${matchedResults[rIdx].matchMethod} + Split Match`;
          matchedResults[rIdx].matchReason = `${subset.length} split transactions ka total ${mk} ke remaining payable se exact match hua`;
        }
      }
    }
  }

  // Step 3: Build complete Vendor Profiles & Monthly Reconciliation
  const vendorProfiles: VendorProfileData[] = companyVendors
    .map((vendor) => {
      const vPayments = companyPayments.filter((p) => p.vendor_id === vendor.id);
      const vTrips = companyTrips
        .filter((t) => t.vendor_id === vendor.id)
        .sort((a, b) => (b.trip_date || "").localeCompare(a.trip_date || ""));
      const vMis = matchedResults
        .filter((m) => m.vendorId === vendor.id)
        .sort((a, b) => b.tx.transaction_date.localeCompare(a.tx.transaction_date));

      const allMonths = new Set<string>([
        ...vPayments.map((p) => p.month_key),
        ...vTrips.map((t) => t.month_key),
        ...vMis.map((m) => m.matchedMonth).filter((x): x is string => Boolean(x)),
      ]);

      const unallocatedReviewItems = vMis.filter((m) => m.matchingStatus === "Allocation Review Required");

      const monthlyReconciliation: VendorMonthReconciliation[] = [...allMonths]
        .sort()
        .reverse()
        .map((monthKey) => {
          const paymentRecord = vPayments.find((p) => p.month_key === monthKey) || null;
          const mTrips = vTrips.filter((t) => t.month_key === monthKey);
          const routeTripCount = mTrips.length;
          const routeSlabTotal = mTrips.reduce((s, t) => s + Number(t.slab_rate || 0), 0);
          const routeTdsTotal = mTrips.reduce((s, t) => s + Number(t.tds_amount || 0), 0);

          const excelTripCount = paymentRecord ? Number(paymentRecord.trip_count) : routeTripCount;
          const slabAmount =
            paymentRecord && Number(paymentRecord.slab_amount) > 0
              ? Number(paymentRecord.slab_amount)
              : routeSlabTotal;
          const tdsAmount =
            paymentRecord && Number(paymentRecord.tds_amount) > 0
              ? Number(paymentRecord.tds_amount)
              : routeTdsTotal;
          const rawPaymentPayable = paymentRecord ? Number(paymentRecord.payable_after_tds) : 0;
          const payableAfterTds =
            rawPaymentPayable > 0
              ? rawPaymentPayable
              : Math.max(0, slabAmount - tdsAmount);
          const penaltyAmount = paymentRecord ? Number(paymentRecord.penalty_amount) : 0;
          const excelAdvance = paymentRecord ? Number(paymentRecord.advance_amount) : 0;
          const excelNetPaidColumn = paymentRecord ? Number(paymentRecord.net_paid_amount) : 0;
          const excelMarkedPaid = paymentRecord ? Number(paymentRecord.actual_paid_amount) : 0;

          const monthMis = vMis.filter((m) => m.matchedMonth === monthKey);
          const misPaidEntries = monthMis.filter((m) => m.isPaidOutflow);
          const misAdvanceEntries = monthMis.filter((m) => m.isAdvance);
          const misPaid = misPaidEntries.reduce((s, m) => s + Number(m.tx.amount || 0), 0);
          const misAdvance = misAdvanceEntries.reduce((s, m) => s + Number(m.tx.amount || 0), 0);

          // Anti-double-counting for advance:
          // If Excel already deducted advance in Net Paid, use Math.max(excelAdvance, misAdvance)
          const effectiveAdvance = Math.max(excelAdvance, misAdvance);
          const baseNet =
            excelNetPaidColumn > 0
              ? excelNetPaidColumn
              : Math.max(0, payableAfterTds - penaltyAmount - excelAdvance);
          const extraMisAdvance = misAdvance > excelAdvance + TOLERANCE ? misAdvance - excelAdvance : 0;
          const netPayableTarget = Math.max(0, baseNet - extraMisAdvance);

          // Counted paid uses the strongest clear source without double-counting:
          // workbook Marked-Paid and matched MIS outflows are alternative evidence.
          // This is not bank verification; prefer the larger value, never add both.
          const confirmedPaid = Math.max(misPaid, excelMarkedPaid);
          const pendingAmount = Math.max(0, netPayableTarget - confirmedPaid);

          const reasons: string[] = [];
          if (misPaidEntries.length > 0) {
            reasons.push(`${misPaidEntries.length} MIS payment txn(s) matched`);
          }
          if (excelAdvance > 0 && misAdvance > 0 && Math.abs(excelAdvance - misAdvance) <= TOLERANCE) {
            reasons.push("Excel & MIS advance deduplicated");
          } else if (extraMisAdvance > 0) {
            reasons.push(`MIS advance Excel se ₹${extraMisAdvance.toFixed(0)} zyada hai`);
          }

          const touchesReview = unallocatedReviewItems.some(
            (r) =>
              r.candidateMonths.includes(monthKey) ||
              (r.candidateMonths.length === 0 && pendingAmount > TOLERANCE)
          );

          const excelVsMisMismatch =
            (excelMarkedPaid > TOLERANCE &&
              Math.abs(misPaid - excelMarkedPaid) > TOLERANCE) ||
            (netPayableTarget > 0 && misPaid > netPayableTarget + TOLERANCE) ||
            (netPayableTarget <= TOLERANCE && misPaid > TOLERANCE);

          const routeVsExcelMismatch =
            Boolean(paymentRecord) &&
            routeTripCount > 0 &&
            (Math.abs(Number(paymentRecord!.trip_count) - routeTripCount) > 0 ||
              (Number(paymentRecord!.slab_amount) > 0 && Math.abs(Number(paymentRecord!.slab_amount) - routeSlabTotal) > TOLERANCE));

          if (excelMarkedPaid > TOLERANCE && misPaid <= TOLERANCE) {
            reasons.push("Excel mein Paid marked hai, lekin MIS payment entry nahi mili");
          } else if (excelMarkedPaid > TOLERANCE && Math.abs(misPaid - excelMarkedPaid) > TOLERANCE) {
            reasons.push("Excel marked Paid aur MIS paid amount alag hain");
          }
          if (misPaid > netPayableTarget + TOLERANCE) {
            reasons.push("MIS paid net payable se zyada hai");
          }
          if (routeVsExcelMismatch && paymentRecord) {
            reasons.push(
              `Route trips (${routeTripCount}) / slab vs Excel summary (${paymentRecord.trip_count}) mein difference`
            );
          }
          if (touchesReview) {
            reasons.push("Unallocated MIS transaction review required");
          }

          let status: ReconciliationStatus;
          if (touchesReview && pendingAmount > TOLERANCE) {
            status = "Allocation Review Required";
          } else if (excelVsMisMismatch || routeVsExcelMismatch) {
            status = "Mismatch";
          } else if (netPayableTarget <= TOLERANCE && (effectiveAdvance > 0 || payableAfterTds > 0)) {
            status = "Advance";
          } else if (netPayableTarget > 0 && Math.abs(confirmedPaid - netPayableTarget) <= TOLERANCE) {
            status = "Paid";
          } else if (confirmedPaid > TOLERANCE && confirmedPaid < netPayableTarget - TOLERANCE) {
            status = "Partially Paid";
          } else if (touchesReview) {
            status = "Allocation Review Required";
          } else {
            status = "Pending";
          }

          return {
            monthKey,
            paymentRecord,
            routeTripCount,
            routeSlabTotal,
            excelTripCount,
            slabAmount,
            tdsAmount,
            payableAfterTds,
            penaltyAmount,
            excelAdvance,
            misAdvance,
            effectiveAdvance,
            netPayableTarget,
            excelNetPaidColumn,
            excelMarkedPaid,
            misPaid,
            misPaidCount: misPaidEntries.length,
            confirmedPaid,
            pendingAmount,
            status,
            reasons,
            hasReviewItems: touchesReview,
            sourceFile: paymentRecord?.source_file || mTrips[0]?.source_file || null,
          };
        });

      // Collect drivers and vehicles
      const driverSet = new Set<string>();
      if (vendor.driver_name && norm(vendor.driver_name)) driverSet.add(norm(vendor.driver_name));
      const vehicleMap = new Map<string, number>();
      if (vendor.vehicle_registration && norm(vendor.vehicle_registration)) {
        vehicleMap.set(norm(vendor.vehicle_registration), 0);
      }
      for (const t of vTrips) {
        if (t.driver_name && norm(t.driver_name)) driverSet.add(norm(t.driver_name));
        if (t.vehicle_registration && norm(t.vehicle_registration)) {
          const reg = norm(t.vehicle_registration);
          vehicleMap.set(reg, (vehicleMap.get(reg) || 0) + 1);
        }
      }

      const totalTrips = monthlyReconciliation.reduce((s, r) => s + Math.max(r.excelTripCount, r.routeTripCount), 0);
      const totalSlab = monthlyReconciliation.reduce((s, r) => s + r.slabAmount, 0);
      const totalTds = monthlyReconciliation.reduce((s, r) => s + r.tdsAmount, 0);
      const totalPayable = monthlyReconciliation.reduce((s, r) => s + r.payableAfterTds, 0);
      const totalPenalty = monthlyReconciliation.reduce((s, r) => s + r.penaltyAmount, 0);
      const totalAdvance = monthlyReconciliation.reduce((s, r) => s + r.effectiveAdvance, 0);
      const totalNetPayable = monthlyReconciliation.reduce((s, r) => s + r.netPayableTarget, 0);
      const totalMisPaid = vMis
        .filter((m) => m.isPaidOutflow)
        .reduce((s, m) => s + Number(m.tx.amount || 0), 0);
      const totalExcelMarkedPaid = monthlyReconciliation.reduce((s, r) => s + r.excelMarkedPaid, 0);
      const totalConfirmedPaid = monthlyReconciliation.reduce((s, r) => s + r.confirmedPaid, 0);
      const totalPending = monthlyReconciliation.reduce((s, r) => s + r.pendingAmount, 0);
      const runningNetBalance = totalNetPayable - totalConfirmedPaid;

      const mismatchCount = monthlyReconciliation.filter((r) => r.status === "Mismatch").length;
      const reviewCount = unallocatedReviewItems.length;

      let overallStatus: ReconciliationStatus;
      if (reviewCount > 0) overallStatus = "Allocation Review Required";
      else if (mismatchCount > 0) overallStatus = "Mismatch";
      else if (totalPending <= TOLERANCE && totalConfirmedPaid > 0) overallStatus = "Paid";
      else if (totalConfirmedPaid > TOLERANCE && totalPending > TOLERANCE) overallStatus = "Partially Paid";
      else if (totalAdvance > 0 && totalPayable <= TOLERANCE) overallStatus = "Advance";
      else overallStatus = "Pending";

      return {
        vendor,
        company,
        drivers: [...driverSet],
        vehicles: [...vehicleMap.entries()]
          .map(([registration, tripCount]) => ({ registration, tripCount }))
          .sort((a, b) => b.tripCount - a.tripCount),
        totalTrips,
        totalSlab,
        totalPayable,
        totalTds,
        totalPenalty,
        totalAdvance,
        totalNetPayable,
        totalMisPaid,
        totalExcelMarkedPaid,
        totalConfirmedPaid,
        totalPending,
        runningNetBalance,
        overallStatus,
        mismatchCount,
        reviewCount,
        monthlyReconciliation,
        trips: vTrips,
        misLedger: vMis,
        reviewItems: unallocatedReviewItems,
      };
    })
    .filter((vp) => vp.totalTrips > 0 || vp.monthlyReconciliation.length > 0 || vp.misLedger.length > 0)
    .sort((a, b) => a.vendor.vendor_name.localeCompare(b.vendor.vendor_name));

  // Step 4: Company-wide monthly summary & import status
  const allCompanyMonths = new Set<string>([
    ...companyPayments.map((p) => p.month_key),
    ...companyTrips.map((t) => t.month_key),
    ...companyBatches.map((b) => b.month_key),
    ...companyMis.map((x) => (x.transaction_date || "").slice(0, 7)).filter(Boolean),
  ]);

  const monthlySummary: CompanyMonthSummary[] = [...allCompanyMonths]
    .sort()
    .reverse()
    .map((monthKey) => {
      const mBatches = companyBatches.filter((b) => b.month_key === monthKey);
      const completed = mBatches.some((b) => b.status === "completed");
      const failed = mBatches.some((b) => b.status === "failed");
      const processing = mBatches.some((b) => b.status === "processing");
      const mTrips = companyTrips.filter((t) => t.month_key === monthKey);
      const mPayments = companyPayments.filter((p) => p.month_key === monthKey);

      const importStatus = completed
        ? failed
          ? "Completed · some failed"
          : "Completed"
        : processing
        ? "Processing"
        : failed
        ? "Failed"
        : mPayments.length || mTrips.length
        ? "Imported (no batch log)"
        : "Not imported";

      const vendorMonthRows = vendorProfiles
        .map((vp) => vp.monthlyReconciliation.find((r) => r.monthKey === monthKey))
        .filter((x): x is VendorMonthReconciliation => Boolean(x));

      const monthMis = companyMis.filter((x) => (x.transaction_date || "").slice(0, 7) === monthKey);

      return {
        monthKey,
        importStatus,
        batchCount: mBatches.length,
        routeCount: mTrips.length,
        excelTripCount: vendorMonthRows.reduce((s, r) => s + Math.max(r.excelTripCount, r.routeTripCount), 0),
        paymentSummaryCount: mPayments.length,
        vendorCount: vendorMonthRows.length,
        slabAmount: vendorMonthRows.reduce((s, r) => s + r.slabAmount, 0),
        tdsAmount: vendorMonthRows.reduce((s, r) => s + r.tdsAmount, 0),
        payableAfterTds: vendorMonthRows.reduce((s, r) => s + r.payableAfterTds, 0),
        penaltyAmount: vendorMonthRows.reduce((s, r) => s + r.penaltyAmount, 0),
        effectiveAdvance: vendorMonthRows.reduce((s, r) => s + r.effectiveAdvance, 0),
        netPayableTarget: vendorMonthRows.reduce((s, r) => s + r.netPayableTarget, 0),
        excelMarkedPaid: vendorMonthRows.reduce((s, r) => s + r.excelMarkedPaid, 0),
        confirmedPaid: vendorMonthRows.reduce((s, r) => s + r.confirmedPaid, 0),
        pendingAmount: vendorMonthRows.reduce((s, r) => s + r.pendingAmount, 0),
        mismatchCount: vendorMonthRows.filter((r) => r.status === "Mismatch").length,
        reviewCount: vendorMonthRows.filter((r) => r.status === "Allocation Review Required").length,
        misCount: monthMis.length,
        misPaidTotal: monthMis.filter(isPaidOutflowTx).reduce((s, x) => s + Number(x.amount || 0), 0),
        misAdvanceTotal: monthMis.filter(isAdvanceTx).reduce((s, x) => s + Number(x.amount || 0), 0),
      };
    });

  const companyMisLedger = [...matchedResults].sort((a, b) =>
    b.tx.transaction_date.localeCompare(a.tx.transaction_date)
  );
  const companyReviewQueue = companyMisLedger.filter(
    (m) => m.matchingStatus === "Allocation Review Required"
  );

  const latestBatch = [...companyBatches].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  )[0];
  const latestImportStatus = latestBatch
    ? `${latestBatch.month_key}: ${latestBatch.status}`
    : monthlySummary[0]?.importStatus || "No imports yet";

  const totalNetPayable = vendorProfiles.reduce((s, v) => s + v.totalNetPayable, 0);
  const totalMisPaid = companyMisLedger
    .filter((m) => m.isPaidOutflow)
    .reduce((s, m) => s + Number(m.tx.amount || 0), 0);
  const totalConfirmedPaid = vendorProfiles.reduce((s, v) => s + v.totalConfirmedPaid, 0);

  return {
    company,
    vendorProfiles,
    vendorCount: vendorProfiles.length,
    totalTrips: vendorProfiles.reduce((s, v) => s + v.totalTrips, 0),
    totalRouteTrips: companyTrips.length,
    totalSlab: vendorProfiles.reduce((s, v) => s + v.totalSlab, 0),
    totalTds: vendorProfiles.reduce((s, v) => s + v.totalTds, 0),
    totalPayable: vendorProfiles.reduce((s, v) => s + v.totalPayable, 0),
    totalPenalty: vendorProfiles.reduce((s, v) => s + v.totalPenalty, 0),
    totalNetPayable,
    totalExcelMarkedPaid: vendorProfiles.reduce((s, v) => s + v.totalExcelMarkedPaid, 0),
    totalConfirmedPaid: vendorProfiles.reduce((s, v) => s + v.totalConfirmedPaid, 0),
    totalMisPaid,
    totalPending: vendorProfiles.reduce((s, v) => s + v.totalPending, 0),
    runningNetBalance: totalNetPayable - totalConfirmedPaid,
    totalAdvances: vendorProfiles.reduce((s, v) => s + v.totalAdvance, 0),
    mismatchCount: vendorProfiles.reduce((s, v) => s + v.mismatchCount, 0),
    reviewRequiredCount: companyReviewQueue.length,
    latestImportStatus,
    monthlySummary,
    companyMisLedger,
    companyReviewQueue,
  };
}
