import { API_BASE, type ApiErrorResponse, type HealthResponse } from '../../shared/contracts';
import type { AuthOptions, AuthResponse, DemoAccount, OnboardingInput } from '../../shared/auth';
import type { ListingDetail, ListingFields, ListingMutation, ListingPage, ReviewDecision, SellerAction } from '../../shared/listings';
import type { MarketplacePage, PublicListingDetail } from '../../shared/marketplace';
import type { InboxPage, MessageInput, MessagePage, MessageResult } from '../../shared/enquiries';
import type { Comparison, EvidenceReport, OwnershipEstimate, OwnershipInputs, ReportAvailability, SavedPage, SavedRecord } from '../../shared/buyerTools';
import type { Complaint, ComplaintCategory, ComplaintStatus, ComplaintTarget, MockPayment, Offer, TestDrive, TransactionPage } from '../../shared/transactions';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly requestId?: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestJson<T>(path: string, { method = 'GET', body, signal }: {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
} = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    signal,
  });

  const isJson = response.headers.get('Content-Type')?.includes('application/json');
  const payload = isJson ? await response.json() : undefined;
  if (!response.ok || payload === undefined) {
    const error = (payload as ApiErrorResponse | undefined)?.error;
    throw new ApiError(
      error?.message ?? 'Temporarily unavailable.',
      response.status,
      error?.code ?? 'UNEXPECTED_RESPONSE',
      error?.requestId ?? response.headers.get('X-Request-Id') ?? undefined,
      error?.fieldErrors,
    );
  }
  return payload as T;
}

export function getHealth(signal?: AbortSignal) {
  return requestJson<HealthResponse>('/health', { signal });
}

export const authApi = {
  options: (signal?: AbortSignal) => requestJson<AuthOptions>('/auth/options', { signal }),
  me: (signal?: AbortSignal) => requestJson<AuthResponse>('/me', { signal }),
  demo: (account: DemoAccount) => requestJson<AuthResponse>('/auth/demo', { method: 'POST', body: { account } }),
  onboard: (input: OnboardingInput) => requestJson<AuthResponse>('/auth/onboarding', { method: 'POST', body: input }),
  updateName: (displayName: string) => requestJson<AuthResponse>('/me', { method: 'PATCH', body: { displayName } }),
  logout: () => requestJson<{ ok: true }>('/auth/logout', { method: 'POST' }),
};

const sellerListings = '/seller/listings';
const adminListings = '/admin/listings';

export const marketplaceApi = {
  browse: (query: string, signal?: AbortSignal) => requestJson<MarketplacePage>(`/listings?${query}`, { signal }),
  detail: (slug: string, signal?: AbortSignal) => requestJson<PublicListingDetail>(`/listings/by-slug/${encodeURIComponent(slug)}`, { signal }),
};

export const enquiriesApi = {
  start: (listingId: string, body: MessageInput) =>
    requestJson<MessageResult>(`/listings/${listingId}/enquiries`, { method: 'POST', body }),
  inbox: (query: string, signal?: AbortSignal) => requestJson<InboxPage>(`/conversations?${query}`, { signal }),
  history: (id: string, cursor?: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({ limit: '20', ...(cursor ? { cursor } : {}) });
    return requestJson<MessagePage>(`/conversations/${id}/messages?${params}`, { signal });
  },
  reply: (id: string, body: MessageInput) =>
    requestJson<MessageResult>(`/conversations/${id}/messages`, { method: 'POST', body }),
};

export const buyerApi = {
  saved: (query: string, signal?: AbortSignal) => requestJson<SavedPage>(`/saved-listings?${query}`, { signal }),
  savedStatus: (ids: string, signal?: AbortSignal) =>
    requestJson<{ items: SavedRecord[] }>(`/saved-listings/status?${new URLSearchParams({ ids })}`, { signal }),
  save: (id: string) => requestJson<SavedRecord>(`/listings/${id}/save`, { method: 'POST' }),
  remove: (id: string) => requestJson<{ removed: boolean }>(`/saved-listings/${id}`, { method: 'DELETE' }),
  compare: (ids: string, signal?: AbortSignal) =>
    requestJson<Comparison>(`/listings/compare?${new URLSearchParams({ ids })}`, { signal }),
  reportSummary: (id: string, signal?: AbortSignal) =>
    requestJson<ReportAvailability>(`/listings/${id}/ai-reports`, { signal }),
  report: (id: string, signal?: AbortSignal) => requestJson<EvidenceReport>(`/ai-reports/${id}`, { signal }),
  generate: (id: string) => requestJson<{ id: string }>(`/listings/${id}/ai-reports`, { method: 'POST' }),
  ownership: (inputs: OwnershipInputs) => requestJson<OwnershipEstimate>('/tools/ownership-cost', { method: 'POST', body: inputs }),
};

export const transactionApi = {
  drives: (query: string, signal?: AbortSignal) => requestJson<TransactionPage<TestDrive>>(`/test-drive-requests?${query}`, { signal }),
  offers: (query: string, signal?: AbortSignal) => requestJson<TransactionPage<Offer>>(`/offers?${query}`, { signal }),
  offer: (id: string, signal?: AbortSignal) => requestJson<Offer>(`/offers/${id}`, { signal }),
  requestDrive: (id: string, body: { start: string; end: string; buyerNote?: string; idempotency_key: string }) =>
    requestJson<{ id: string }>(`/listings/${id}/test-drive-requests`, { method: 'POST', body }),
  makeOffer: (id: string, body: { amountPaise: number; message?: string; idempotency_key: string }) =>
    requestJson<{ id: string }>(`/listings/${id}/offers`, { method: 'POST', body }),
  action: (kind: 'offers' | 'test-drive-requests', id: string, body: { action: string; revision: number; start?: string; end?: string }) =>
    requestJson<{ id: string }>(`/${kind}/${id}`, { method: 'PATCH', body }),
  pay: (id: string, body: { outcome: 'success' | 'failure'; idempotency_key: string }) =>
    requestJson<MockPayment>(`/offers/${id}/mock-payment`, { method: 'POST', body }),
  complain: (body: ComplaintTarget & { category: ComplaintCategory; description: string }) =>
    requestJson<{ id: string }>(`/complaints`, { method: 'POST', body }),
  complaints: (query: string, signal?: AbortSignal) => requestJson<TransactionPage<Complaint>>(`/complaints?${query}`, { signal }),
  adminComplaints: (query: string, signal?: AbortSignal) => requestJson<TransactionPage<Complaint>>(`/admin/complaints?${query}`, { signal }),
  reviewComplaint: (id: string, body: { expectedStatus: ComplaintStatus; status: ComplaintStatus; resolutionNote: string }) =>
    requestJson<{ id: string }>(`/admin/complaints/${id}`, { method: 'PATCH', body }),
};

export const listingsApi = {
  inventory: (query: URLSearchParams, signal?: AbortSignal) =>
    requestJson<ListingPage>(`${sellerListings}?${query}`, { signal }),
  queue: (query: URLSearchParams, signal?: AbortSignal) =>
    requestJson<ListingPage>(`${adminListings}/review-queue?${query}`, { signal }),
  sellerDetail: (id: string, signal?: AbortSignal) => requestJson<ListingDetail>(`${sellerListings}/${id}`, { signal }),
  reviewDetail: (id: string, signal?: AbortSignal) => requestJson<ListingDetail>(`${adminListings}/${id}`, { signal }),
  create: (fields: ListingFields, draftKey: string) =>
    requestJson<ListingMutation>(sellerListings, { method: 'POST', body: { ...fields, draftKey } }),
  edit: (id: string, revision: number, fields: ListingFields) =>
    requestJson<ListingMutation>(`${sellerListings}/${id}`, { method: 'PATCH', body: { ...fields, revision } }),
  submit: (id: string, revision: number) =>
    requestJson<ListingMutation>(`${sellerListings}/${id}/submit`, { method: 'POST', body: { revision } }),
  sellerAction: (id: string, revision: number, action: SellerAction) =>
    requestJson<ListingMutation>(`${sellerListings}/${id}/status`, { method: 'POST', body: { revision, action } }),
  review: (id: string, revision: number, decision: ReviewDecision, reason: string, privateNote: string) =>
    requestJson<ListingMutation>(`${adminListings}/${id}/review`, { method: 'POST', body: { revision, decision, reason, privateNote } }),
};
