export type Role = 'admin' | 'manager' | 'accountant' | 'collector' | 'maintenance' | 'parking' | 'auditor';
export interface Floor { id: string; floorKey: string; name: string; totalUnits: number; rentedUnits: number; freeUnits: number; underMaintenance: number }
export interface Unit {
  id: string; unitNumber: string; sizeM2: number | null; baseRent: number; rentWithVat: number; status: string;
  equipment: string | null; problems: string | null; floorName: string; floorKey: string; tenantId: number | null; tenantName: string | null;
  leaseId: number | null; rentedDate: string | null;
  shopType?: string | null;   // what it is shown as in the 3D person view (three/shopKinds.ts)
}
export interface Lease {
  leaseId: number; tenantId: number; unitId: string; unitNumber: string; unitSize: number | null; floorName: string; floorKey: string;
  rent: number; billAmount: number | null; startDate: string; endDate: string; assignmentType: string;
  rentPaidThrough: string | null; billPaidThrough: string | null; rentDays: number; billDays: number | null; contractDays: number;
  bills: BillLine[]; chargesUnpaid: number;
}
export type BillType = 'service' | 'water' | 'electricity' | 'other';
export interface BillLine { type: BillType; monthly: number; note: string | null }
export const BILL_TYPES: { key: BillType; label: string }[] = [
  { key: 'service', label: 'Service charge' }, { key: 'water', label: 'Water' }, { key: 'electricity', label: 'Electricity' }, { key: 'other', label: 'Other' }];
export interface Tenant {
  id: number; fullName: string; phone: string; email: string | null; nationalId: string | null; tin: string | null;
  status: 'active' | 'inactive'; notes: string | null; leases: Lease[]; numberOfUnits: number;
  lateFlag: 'overdue' | 'repeat_late' | null; overdueDays: number; latePayments12m: number;
  documents: number; plates: string[];
}
export interface Penalty {
  id: number; status: string; amount: number; negotiatedAmount: number | null; reason: string; description: string | null;
  overdueDays: number; tenantName: string; unitNumber: string;
}
export interface ParkingSession {
  id: number; plate: string; carName: string | null; spaceId: string | null; timeIn: string; timeOut: string | null; status: string; fee: number | null;
  tenantName: string | null; tenantUnits: string | null; kind: 'customer' | 'visitor'; feeComputed: number | null; paymentMethod: string | null; paymentRef: string | null;
}
export interface ParkingTariff {
  freeMinutes: number; firstHour: number | null; perExtraHour: number | null; dailyMax: number | null; customerFree: boolean;
  capacity: number | null; customerSpaces: number | null; telebirrMerchant: string | null;
}
export interface Vehicle { id: number; plate: string; carName: string | null; color: string | null; passUntil: string | null; tenantId: number; tenantName: string; tenantUnits: string | null; passValid: boolean }
export interface DocumentRow { id: number; docType: string; fileName: string; contentType: string; bytes: number; note: string | null; expiresOn: string | null;
  leaseId: number | null; unitNumber: string | null; uploadedAt: string; uploadedBy: string | null; expired: boolean }
export const DOC_TYPES: { key: string; label: string }[] = [
  { key: 'contract', label: 'Rental contract' }, { key: 'id_card', label: 'ID card / passport' }, { key: 'trade_license', label: 'Trade licence' },
  { key: 'tin_certificate', label: 'TIN certificate' }, { key: 'vat_certificate', label: 'VAT certificate' }, { key: 'handover', label: 'Handover / keys form' },
  { key: 'photo', label: 'Photo of the shop' }, { key: 'other', label: 'Other' }];
export interface Charge { id: number; leaseId: number; tenantId: number; tenantName: string; unitNumber: string; chargedOn: string; kind: string; meterNo: string | null;
  kwh: number | null; token: string | null; amount: number; description: string | null; paidOn: string | null; method: string | null; transactionId: string | null }
export const CHARGE_KINDS: { key: string; label: string }[] = [
  { key: 'meter_topup', label: 'Prepaid meter top-up' }, { key: 'generator', label: 'Generator share' }, { key: 'repair', label: 'Repair' },
  { key: 'key_card', label: 'Key / card' }, { key: 'cleaning', label: 'Cleaning' }, { key: 'other', label: 'Other' }];
export interface Item { id: number; name: string; code: string | null; category: string | null; quantity: number; cost: number | null; condition: string | null;
  problem: string | null; notes: string | null; purchasedOn: string | null; supplier: string | null; unitNumber: string | null; out: number; available: number }
export interface Assignment { id: number; itemId: number; itemName: string; itemCode: string | null; quantity: number; tenantId: number | null; tenantName: string | null;
  unitNumber: string | null; staffName: string | null; assignedOn: string; conditionOut: string; note: string | null; returnedOn: string | null;
  conditionIn: string | null; returnQty: number | null; returnNote: string | null }
export const roleIs = (role: string, ...roles: string[]) => roles.includes(role);
export interface Branding { company: { name: string; tagline: string | null }; building: { code: string; name: string } | null; photos: { position: number; caption: string | null; url: string }[];
  model?: { url: string; geometrySource: string; map?: { links: import('../three/Building').MapLink[]; shapes: import('../three/Building').MapShape[] } } | null }
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'cheque', 'telebirr', 'cbe_birr', 'other_mobile_money', 'card', 'other'] as const;
