import type { FeaturedVehicle } from './contracts';
import type { ListingFields } from './listings';

export const MARKETPLACE_SORTS = ['latest', 'price-asc', 'price-desc'] as const;
export type MarketplaceSort = (typeof MARKETPLACE_SORTS)[number];
export const MARKETPLACE_FILTERS = [
  'q', 'make', 'model', 'city', 'year', 'fuel', 'transmission', 'minPricePaise', 'maxPricePaise',
] as const;
export type MarketplaceFilter = (typeof MARKETPLACE_FILTERS)[number];

export interface MarketplaceVehicle extends Omit<FeaturedVehicle, 'image'> {
  id: string;
  slug: string;
  image: string | null;
  publishedAt: string;
}

export interface MarketplacePage {
  items: MarketplaceVehicle[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PublicListingDetail extends Omit<ListingFields, 'title' | 'make' | 'model' | 'city' | 'stateCode' |
  'manufactureYear' | 'fuelType' | 'transmission' | 'odometerKm' | 'askingPricePaise'> {
  id: string;
  slug: string;
  title: string;
  make: string;
  model: string;
  city: string;
  stateCode: string;
  manufactureYear: number;
  fuelType: NonNullable<ListingFields['fuelType']>;
  transmission: NonNullable<ListingFields['transmission']>;
  odometerKm: number;
  askingPricePaise: number;
  publishedAt: string;
  seller: { type: 'individual' | 'dealer'; businessName: string | null; verification: 'unverified' };
}
