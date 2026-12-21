export type Role = 'admin' | 'manager' | 'accountant' | 'collector' | 'maintenance' | 'parking' | 'auditor';
export interface Floor { id: string; floorKey: string; name: string; totalUnits: number; rentedUnits: number; freeUnits: number; underMaintenance: number }
export interface Unit {
  id: string; unitNumber: string; sizeM2: number | null; baseRent: number; rentWithVat: number; status: string;
  equipment: string | null; problems: string | null; floorName: string; floorKey: string; tenantId: number | null; tenantName: string | null;
  leaseId: number | null; rentedDate: string | null;
}
export interface Lease {
  leaseId: number; tenantId: number; unitId: string; unitNumber: string; unitSize: number | null; floorName: string; floorKey: string;
  rent: number; billAmount: number | null; startDate: string; endDate: string; assignmentType: string;
  rentPaidThrough: string | null; billPaidThrough: string | null; rentDays: number; billDays: number | null; contractDays: number;
}
export interface Tenant {
  id: number; fullName: string; phone: string; email: string | null; nationalId: string | null; tin: string | null;
  status: 'active' | 'inactive'; notes: string | null; leases: Lease[]; numberOfUnits: number;
  lateFlag: 'overdue' | 'repeat_late' | null; overdueDays: number; latePayments12m: number;
}
export interface Penalty {
  id: number; status: string; amount: number; negotiatedAmount: number | null; reason: string; description: string | null;
  overdueDays: number; tenantName: string; unitNumber: string;
}
export interface ParkingSession {
  id: number; plate: string; carName: string | null; spaceId: string | null; timeIn: string; timeOut: string | null; status: string; fee: number | null;
  tenantName: string | null; kind: 'customer' | 'visitor'; feeComputed: number | null; paymentMethod: string | null; paymentRef: string | null;
}
export interface ParkingTariff {
  freeMinutes: number; firstHour: number | null; perExtraHour: number | null; dailyMax: number | null; customerFree: boolean;
  capacity: number | null; customerSpaces: number | null; telebirrMerchant: string | null;
}
export interface Vehicle { id: number; plate: string; carName: string | null; color: string | null; passUntil: string | null; tenantId: number; tenantName: string; passValid: boolean }
export interface Branding { company: { name: string; tagline: string | null }; building: { code: string; name: string } | null; photos: { position: number; caption: string | null; url: string }[]; model?: { url: string; geometrySource: string } | null }
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'cheque', 'telebirr', 'cbe_birr', 'other_mobile_money', 'card', 'other'] as const;
