export type TransactionRole = 'buyer' | 'seller';
export type TestDriveStatus = 'requested' | 'reschedule_proposed' | 'accepted' | 'declined' | 'cancelled' | 'completed' | 'expired';
export type OfferStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'expired';
export type PaymentStatus = 'initiated' | 'succeeded' | 'failed';
export type ComplaintStatus = 'open' | 'under_review' | 'resolved' | 'dismissed';
export const COMPLAINT_CATEGORIES = ['suspected_misrepresentation', 'unsafe_contact', 'harassment', 'media_issue', 'other'] as const;
export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];
export const ACTIVITY_NOTE_MAX = 500;
export type ComplaintTarget = { listingId: string; conversationId?: never } | { conversationId: string; listingId?: never };
export interface TransactionPage<T> { items: T[]; nextCursor: string | null }
interface Activity {
  id: string;
  listingTitle: string;
  listingSlug: string | null;
  createdAt: string;
  role: TransactionRole;
  revision: number;
}
export interface TestDrive extends Activity {
  buyerNote: string | null;
  status: TestDriveStatus;
  requestedStart: string;
  requestedEnd: string;
  proposedStart: string | null;
  proposedEnd: string | null;
}
export interface Offer extends Activity {
  message: string | null;
  status: OfferStatus;
  amountPaise: number;
  expiresAt: string;
  paymentStatus: PaymentStatus | null;
}
export interface MockPayment {
  id: string;
  amountPaise: number;
  status: PaymentStatus;
  createdAt: string;
}
export interface Complaint {
  id: string;
  listingTitle: string | null;
  targetUserName: string | null;
  category: ComplaintCategory;
  description: string;
  status: ComplaintStatus;
  createdAt: string;
  updatedAt: string;
  resolutionNote?: string | null;
}
