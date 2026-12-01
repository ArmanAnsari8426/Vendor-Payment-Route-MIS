export type Company = {
  id: string;
  name: string;
  code: string;
};

export type Vendor = {
  id: string;
  company_id: string;
  vendor_name: string;
  vendor_key: string;
  vehicle_registration?: string | null;
  driver_name?: string | null;
};

export type MonthlyPayment = {
  id: string;
  company_id: string;
  vendor_id: string;
  month_key: string;
  trip_count: number;
  slab_amount: number;
  tds_amount: number;
  payable_after_tds: number;
  penalty_amount: number;
  advance_amount: number;
  net_paid_amount: number;
  actual_paid_amount: number;
  pending_amount: number;
  payment_status: string;
  source_file: string | null;
};

export type Trip = {
  id: string;
  company_id: string;
  vendor_id: string | null;
  month_key: string;
  trip_date: string | null;
  trip_id: string;
  office: string | null;
  trip_direction: string | null;
  shift: string | null;
  cab_type: string | null;
  landmark: string | null;
  billing_zone: string | null;
  slab_rate: number | null;
  tds_amount: number | null;
  vehicle_registration: string | null;
  vendor_name: string | null;
  driver_name?: string | null;
  planned_emp_count: number | null;
  travelled_emp_count: number | null;
  source_file?: string | null;
  source_row?: number | null;
};

export type MisTransaction = {
  id: string;
  company_id: string;
  transaction_date: string;
  value_date?: string | null;
  party_name: string | null;
  description: string | null;
  amount: number;
  transaction_type: "paid" | "received" | "advance" | "balance" | string;
  remarks: string | null;
  cheque_no?: string | null;
  crdr?: string | null;
  tax_id?: string | null;
  month_label?: string | null;
  location?: string | null;
  source_company?: string | null;
  source_sheet?: string | null;
  source_hash?: string | null;
};

export type ImportBatch = {
  id: string;
  company_id: string;
  file_name: string;
  month_key: string;
  route_rows: number;
  payment_rows: number;
  routes_inserted: number;
  routes_duplicate: number;
  payments_inserted: number;
  payments_duplicate: number;
  status: string;
  error_message?: string | null;
  created_at: string;
};

export type PaymentAllocationOverride = {
  id?: string;
  company_id: string;
  transaction_id: string;
  vendor_id: string | null;
  month_key: string | null;
  allocation_status: "confirmed" | "ignored";
  notes?: string | null;
};

export type ReconciliationStatus =
  | "Paid"
  | "Partially Paid"
  | "Pending"
  | "Mismatch"
  | "Advance"
  | "Allocation Review Required";

export type LedgerMatchStatus =
  | "Matched"
  | "Admin Verified"
  | "Allocation Review Required"
  | "Unmatched"
  | "Ignored";

export type MatchedMisTransaction = {
  tx: MisTransaction;
  vendorId: string | null;
  vendorName: string | null;
  candidateVendorIds: string[];
  matchedMonth: string | null;
  candidateMonths: string[];
  matchingStatus: LedgerMatchStatus;
  matchMethod: string;
  matchReason: string;
  isAdvance: boolean;
  isPaidOutflow: boolean;
  isCredit: boolean;
  reference: string;
};

export type VendorMonthReconciliation = {
  monthKey: string;
  paymentRecord: MonthlyPayment | null;
  routeTripCount: number;
  routeSlabTotal: number;
  excelTripCount: number;
  slabAmount: number;
  tdsAmount: number;
  payableAfterTds: number;
  penaltyAmount: number;
  excelAdvance: number;
  misAdvance: number;
  effectiveAdvance: number;
  netPayableTarget: number;
  excelNetPaidColumn: number;
  excelMarkedPaid: number;
  misPaid: number;
  misPaidCount: number;
  confirmedPaid: number;
  pendingAmount: number;
  status: ReconciliationStatus;
  reasons: string[];
  hasReviewItems: boolean;
  sourceFile: string | null;
};

export type VendorProfileData = {
  vendor: Vendor;
  company: Company;
  drivers: string[];
  vehicles: { registration: string; tripCount: number }[];
  totalTrips: number;
  totalSlab: number;
  totalPayable: number;
  totalTds: number;
  totalPenalty: number;
  totalAdvance: number;
  totalNetPayable: number;
  totalMisPaid: number;
  totalExcelMarkedPaid: number;
  totalConfirmedPaid: number;
  totalPending: number;
  runningNetBalance: number;
  overallStatus: ReconciliationStatus;
  mismatchCount: number;
  reviewCount: number;
  monthlyReconciliation: VendorMonthReconciliation[];
  trips: Trip[];
  misLedger: MatchedMisTransaction[];
  reviewItems: MatchedMisTransaction[];
};

export type CompanyMonthSummary = {
  monthKey: string;
  importStatus: string;
  batchCount: number;
  routeCount: number;
  excelTripCount: number;
  paymentSummaryCount: number;
  vendorCount: number;
  slabAmount: number;
  tdsAmount: number;
  payableAfterTds: number;
  penaltyAmount: number;
  effectiveAdvance: number;
  netPayableTarget: number;
  excelMarkedPaid: number;
  confirmedPaid: number;
  pendingAmount: number;
  mismatchCount: number;
  reviewCount: number;
  misCount: number;
  misPaidTotal: number;
  misAdvanceTotal: number;
};

export type CompanyDashboardData = {
  company: Company;
  vendorProfiles: VendorProfileData[];
  vendorCount: number;
  totalTrips: number;
  totalRouteTrips: number;
  totalSlab: number;
  totalTds: number;
  totalPayable: number;
  totalPenalty: number;
  totalNetPayable: number;
  totalExcelMarkedPaid: number;
  totalConfirmedPaid: number;
  totalMisPaid: number;
  totalPending: number;
  runningNetBalance: number;
  totalAdvances: number;
  mismatchCount: number;
  reviewRequiredCount: number;
  latestImportStatus: string;
  monthlySummary: CompanyMonthSummary[];
  companyMisLedger: MatchedMisTransaction[];
  companyReviewQueue: MatchedMisTransaction[];
};

export type PaymentDraft = {
  vendor_name: string;
  vendor_key: string;
  trip_count: number;
  slab_amount: number;
  tds_amount: number;
  payable_after_tds: number;
  penalty_amount: number;
  advance_amount: number;
  net_paid_amount: number;
  actual_paid_amount: number;
  pending_amount: number;
  payment_status: string;
};

export type TripDraft = Omit<Trip, "id" | "vendor_id" | "company_id"> & {
  vendor_key: string;
  source_file: string;
  source_row: number;
};

export type MisImportRowDraft = {
  sourceRow: number;
  transaction_date: string;
  value_date: string | null;
  description: string | null;
  cheque_no: string | null;
  crdr: string;
  amount: number;
  remarks: string | null;
  source_company: string;
  party_name: string | null;
  tax_id: string | null;
  month_label: string | null;
  location: string | null;
  source_hash: string;
  transaction_type: "paid" | "received";
  source_sheet: string;
  source_file: string;
};

export type TransportPreview = {
  kind: "transport";
  fileName: string;
  monthKey: string;
  detectedSheets: string[];
  detectedHeaders: string[];
  companyCode: string;
  companyId: string;
  payments: PaymentDraft[];
  trips: TripDraft[];
  warnings: string[];
  replaceExisting?: boolean;
  matchInfo?: {
    matchedVendors: number;
    newVendors: number;
    duplicateTrips: number;
    duplicatePayments: number;
    knownVehicles: number;
  };
};

export type MisLedgerPreview = {
  kind: "mis_ledger";
  fileName: string;
  monthKey: string;
  detectedSheets: string[];
  detectedHeaders: string[];
  sourceCompanies: string[];
  companyMapping: Record<string, string>;
  rows: MisImportRowDraft[];
  warnings: string[];
  duplicateCount: number;
};

export type WorkbookPreview = TransportPreview | MisLedgerPreview;
