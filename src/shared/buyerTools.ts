import type { MarketplaceVehicle, PublicListingDetail } from './marketplace';

export interface SavedRecord {
  id: string;
  listingId: string;
}

export interface SavedPage {
  items: { id: string; listing: MarketplaceVehicle | null }[];
  nextCursor: string | null;
}

export interface Comparison {
  items: { id: string; listing: PublicListingDetail | null }[];
}

export type ReportSummaryLabel = 'insufficient_evidence' | 'needs_attention' | 'no_rule_flags';
export const ESTIMATE_MIN_COMPARABLES = 3;
export const ESTIMATE_YEAR_WINDOW = 2;
export const ESTIMATE_SAMPLE_LIMIT = 24;
export const EVIDENCE_RULES_VERSION = '1.0';
export const OWNERSHIP_RULES_VERSION = '1.0';

export interface PriceEstimate {
  status: 'estimated' | 'insufficient_data';
  count: number;
  lowPaise: number | null;
  highPaise: number | null;
  basis: { minCount: number; yearWindow: number; sampleLimit: number; method: 'asking_price_range' };
}

export interface ReportSummary {
  id: string;
  listingId: string;
  title: string;
  generatedAt: string;
  listingVersion: number;
  rulesVersion: string;
  summaryLabel: ReportSummaryLabel;
  askingPricePaise: number;
  estimate: PriceEstimate;
}

export interface EvidenceFinding {
  category: 'seller_claim' | 'price_signal' | 'missing_evidence' | 'verification_status';
  statement: string;
  source: 'seller_input' | 'rule_engine';
  verification: 'unverified' | 'not_available' | 'not_verifiable';
}

export interface EvidenceReport extends ReportSummary {
  listingSlug: string | null;
  findings: EvidenceFinding[];
}

export type ReportAvailability = { state: 'available'; report: ReportSummary } | { state: 'stale' | 'unavailable' };

export interface OwnershipInputs {
  energy: 'fuel' | 'electric';
  distanceKm: number;
  efficiency: number;
  energyPricePaise: number;
  insurancePaise: number;
  maintenancePaise: number;
  otherPaise: number;
}

export interface OwnershipEstimate extends OwnershipInputs {
  calculatedAt: string;
  rulesVersion: string;
  energyCostPaise: number;
  annualPaise: number;
  monthlyPaise: number;
}
