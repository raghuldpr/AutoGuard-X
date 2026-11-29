export const API_BASE = '/api/v1';
export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 20;
export const MAX_COMPARE_ITEMS = 3;

export const LISTING_STATUSES = [
  'draft', 'pending_review', 'changes_requested', 'published',
  'rejected', 'paused', 'sold', 'archived',
] as const;

export type ListingStatus = (typeof LISTING_STATUSES)[number];
export type Role = 'buyer' | 'seller' | 'admin';

export interface HealthResponse {
  status: 'ok';
  requestId: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    requestId: string;
    fieldErrors?: Record<string, string>;
  };
}

export interface FeaturedVehicle {
  title: string;
  year: number;
  odometerKm: number;
  fuel: string;
  transmission: string;
  city: string;
  pricePaise: number;
  image: string;
}
