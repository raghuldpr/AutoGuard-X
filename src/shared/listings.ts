import type { ListingStatus } from './contracts';

export const FUEL_TYPES = ['petrol', 'diesel', 'cng', 'hybrid', 'electric'] as const;
export const TRANSMISSIONS = ['manual', 'automatic'] as const;
export const LISTING_PHOTOS = [
  { path: '/images/aster-metro.webp', label: 'Blue hatchback' },
  { path: '/images/kestrel-trail.webp', label: 'Copper SUV' },
  { path: '/images/sable-crest.webp', label: 'Silver sedan' },
] as const;
export const EDITABLE_STATUSES: readonly ListingStatus[] = ['draft', 'changes_requested', 'paused'];
export const REVIEW_DECISIONS = ['published', 'changes_requested', 'rejected'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
export const SELLER_ACTIONS = ['withdraw', 'pause', 'sold', 'archive'] as const;
export type SellerAction = (typeof SELLER_ACTIONS)[number];

export const SELLER_TRANSITIONS: Record<SellerAction, { from: readonly ListingStatus[]; to: ListingStatus }> = {
  withdraw: { from: ['pending_review'], to: 'draft' },
  pause: { from: ['published'], to: 'paused' },
  sold: { from: ['published', 'paused'], to: 'sold' },
  archive: { from: ['draft', 'changes_requested', 'rejected', 'published', 'paused', 'sold'], to: 'archived' },
};

export interface ListingFields {
  title: string | null;
  make: string | null;
  model: string | null;
  variant: string | null;
  manufactureYear: number | null;
  registrationYear: number | null;
  fuelType: (typeof FUEL_TYPES)[number] | null;
  transmission: (typeof TRANSMISSIONS)[number] | null;
  odometerKm: number | null;
  ownerCount: number | null;
  city: string | null;
  stateCode: string | null;
  askingPricePaise: number | null;
  description: string | null;
  conditionClaim: string | null;
  rcAvailable: boolean | null;
  insuranceAvailable: boolean | null;
  serviceRecordAvailable: boolean | null;
  imagePaths: string[];
}

export interface ListingSummary {
  id: string;
  slug: string;
  title: string | null;
  make: string | null;
  model: string | null;
  city: string | null;
  askingPricePaise: number | null;
  status: ListingStatus;
  revision: number;
  updatedAt: string;
  sellerName: string;
  imagePath: string | null;
}

export interface ListingEvent {
  id: string;
  fromStatus: ListingStatus | null;
  status: ListingStatus;
  reason: string | null;
  createdAt: string;
  privateNote?: string | null;
  actorName?: string | null;
}

export interface ListingDetail extends ListingFields {
  id: string;
  slug: string;
  revision: number;
  status: ListingStatus;
  sellerName: string;
  updatedAt: string;
  publishedAt: string | null;
  history: ListingEvent[];
}

export interface ListingPage {
  items: ListingSummary[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface ListingMutation {
  id: string;
  revision: number;
  status: ListingStatus;
  replayed?: boolean;
}
