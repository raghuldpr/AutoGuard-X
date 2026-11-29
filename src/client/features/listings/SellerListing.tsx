import { useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import {
  EDITABLE_STATUSES, FUEL_TYPES, LISTING_PHOTOS, SELLER_ACTIONS, SELLER_TRANSITIONS, TRANSMISSIONS,
  type ListingDetail, type ListingFields, type ListingMutation, type SellerAction,
} from '../../../shared/listings';
import { ActionDialog } from '../../components/ActionDialog';
import { ApiError, listingsApi } from '../../lib/api';
import { authErrorMessage, useAuth } from '../auth/AuthContext';
import { EvidencePanel } from '../buyer/EvidenceTools';
import { CHECKLIST_LABELS, ListingFacts, ListingHeading, ListingHistory, ListingLoadState, StatusBadge, useListingQuery } from './ListingViews';

const steps = ['Vehicle details', 'Photos', 'Document checklist', 'Preview'];
const numberKeys = ['manufactureYear', 'registrationYear', 'odometerKm', 'ownerCount', 'askingPricePaise'] as const;
type NumberKey = typeof numberKeys[number];
type Input = Omit<ListingFields, NumberKey> & Record<NumberKey, string>;
const blank: Input = {
  title: '', make: '', model: '', variant: '', manufactureYear: '', registrationYear: '',
  fuelType: null, transmission: null, odometerKm: '', ownerCount: '', city: '', stateCode: '',
  askingPricePaise: '', description: '', conditionClaim: '', imagePaths: [],
  rcAvailable: null, insuranceAvailable: null, serviceRecordAvailable: null,
};
const textFields = [
  { key: 'title', label: 'Listing title', length: 160 }, { key: 'make', label: 'Make', length: 80 },
  { key: 'model', label: 'Model', length: 80 }, { key: 'variant', label: 'Variant', length: 80 },
  { key: 'city', label: 'City', length: 100 }, { key: 'stateCode', label: 'State code', length: 2 },
] as const;
const numberFields = [
  { key: 'manufactureYear', label: 'Manufacture year' }, { key: 'registrationYear', label: 'Registration year' },
  { key: 'odometerKm', label: 'Odometer (km)' }, { key: 'ownerCount', label: 'Previous owners' },
] as const;
const checklistKeys = Object.keys(CHECKLIST_LABELS) as (keyof typeof CHECKLIST_LABELS)[];

function inputFrom(listing: ListingDetail): Input {
  const { history: _history, id: _id, slug: _slug, status: _status, revision: _revision,
    sellerName: _sellerName, updatedAt: _updatedAt, publishedAt: _publishedAt, ...fields } = listing;
  const numbers = Object.fromEntries(numberKeys.map((key) => [key, fields[key] === null ? ''
    : key === 'askingPricePaise' ? String(fields[key] / 100) : String(fields[key])])) as Record<NumberKey, string>;
  return { ...fields, ...numbers };
}

function listingPayload(input: Input) {
  const errors: Record<string, string> = {};
  const parsed = Object.fromEntries(numberKeys.map((key) => {
    const value = input[key].trim();
    if (!value) return [key, null];
    if (key === 'askingPricePaise') {
      const [whole, decimal = ''] = value.split('.');
      const paise = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
      if (/^\d+(?:\.\d{1,2})?$/.test(value) && Number.isSafeInteger(paise) && paise > 0) return [key, paise];
      errors[key] = 'Enter a positive amount with up to two decimal places.';
    } else {
      const number = Number(value);
      if (/^\d+$/.test(value) && Number.isSafeInteger(number)) return [key, number];
      errors[key] = 'Enter a whole number.';
    }
    return [key, null];
  })) as Pick<ListingFields, NumberKey>;
  return { fields: { ...input, ...parsed }, errors };
}

function stepFor(errors: Record<string, string>) {
  const keys = Object.keys(errors);
  if (keys.some((key) => key !== 'imagePaths' && !Object.hasOwn(CHECKLIST_LABELS, key))) return 0;
  return errors.imagePaths ? 1 : 2;
}

function suggestedDescription(form: Input) {
  const vehicle = [form.manufactureYear, form.make?.trim(), form.model?.trim(), form.variant?.trim()].filter(Boolean).join(' ');
  if (!form.make?.trim() || !form.model?.trim()) return '';
  const facts = [
    form.fuelType ? `Fuel: ${form.fuelType}` : '',
    form.transmission ? `Transmission: ${form.transmission}` : '',
    /^\d+$/.test(form.odometerKm) ? `Odometer: ${form.odometerKm} km` : '',
    form.city?.trim() ? `Location: ${form.city.trim()}` : '',
  ];
  return [vehicle, ...facts.filter(Boolean)].join('. ') + '.';
}

function SellerForm({ listing, reload }: { listing?: ListingDetail; reload?: () => void }) {
  const { user, load } = useAuth();
  const [form, setForm] = useState<Input>(() => listing ? inputFrom(listing) : {
    ...blank, city: user?.sellerProfile?.city ?? '', stateCode: user?.sellerProfile?.stateCode ?? '',
  });
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<'save' | 'submit' | null>(null);
  const [suggest, setSuggest] = useState(false);
  const draftKey = useRef<string>(null);
  const saved = useRef<ListingMutation | null>(listing ?? null);
  const navigate = useNavigate();
  const { fields, errors: conversionErrors } = listingPayload(form);

  function set<K extends keyof Input>(key: K, value: Input[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: '' }));
  }

  async function save(submit: boolean) {
    if (pending || conflict) return;
    setMessage('');
    setErrors(conversionErrors);
    if (Object.keys(conversionErrors).length) {
      setMessage('Check the highlighted fields.');
      setStep(stepFor(conversionErrors));
      return;
    }
    setPending(submit ? 'submit' : 'save');
    try {
      const previous = saved.current;
      draftKey.current ??= crypto.randomUUID();
      let result = previous ? await listingsApi.edit(previous.id, previous.revision, fields)
        : await listingsApi.create(fields, draftKey.current);
      saved.current = result;
      if (result.replayed) {
        if (result.status !== 'draft' || result.revision !== 1) {
          throw new ApiError('The saved draft has changed. Open it to see the latest version.', 409, 'LISTING_CHANGED');
        }
        result = await listingsApi.edit(result.id, result.revision, fields);
        saved.current = result;
      }
      if (submit) saved.current = await listingsApi.submit(result.id, result.revision);
      navigate('/seller/listings', { state: { notice: submit ? 'Listing submitted for review.' : 'Listing saved.' } });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) void load();
        if (error.fieldErrors && Object.keys(error.fieldErrors).length) {
          setErrors(error.fieldErrors);
          setStep(stepFor(error.fieldErrors));
        }
        setConflict(error.status === 409);
      }
      setMessage(authErrorMessage(error));
    } finally {
      setPending(null);
    }
  }

  function submitStep(event: FormEvent) {
    event.preventDefault();
    if (step < steps.length - 1) setStep(step + 1);
    else void save(true);
  }

  function fieldError(key: keyof Input) {
    return errors[key] && <small id={`error-${key}`} className="field-error">{errors[key]}</small>;
  }
  function validity(key: keyof Input) {
    return { 'aria-invalid': errors[key] ? true : undefined, 'aria-describedby': errors[key] ? `error-${key}` : undefined };
  }
  return <form className="listing-panel listing-stack listing-form" onSubmit={submitStep} noValidate>
    <nav aria-label="Listing steps" className="listing-steps">
      {steps.map((label, index) => <button type="button" key={label} aria-current={index === step ? 'step' : undefined}
        disabled={pending !== null} onClick={() => setStep(index)}>{index + 1}. {label}</button>)}
    </nav>
    <h2>{steps[step]}</h2>
    {message && <p className="auth-message" role="alert">{message}</p>}
    {conflict && <div className="listing-notice">
      <p>Reloading will replace unsaved edits with the current listing.</p>
      {reload ? <button className="button button-secondary" type="button" onClick={reload}>Reload listing</button>
        : saved.current && <Link className="button button-secondary" to={`/seller/listings/${saved.current.id}/edit`}>Open saved listing</Link>}
    </div>}
    <fieldset className="listing-stage" disabled={pending !== null || conflict}>
      {step === 0 && <>
        <div className="listing-field-grid">
          {textFields.map(({ key, label, length }) => <label key={key}>{label}
            <input value={form[key] ?? ''} maxLength={length} {...validity(key)} onChange={(event) => set(key, key === 'stateCode' ? event.target.value.toUpperCase() : event.target.value)} />
            {fieldError(key)}
          </label>)}
          {numberFields.map(({ key, label }) => <label key={key}>{label}
            <input inputMode="numeric" value={form[key]} {...validity(key)} onChange={(event) => set(key, event.target.value)} />
            {fieldError(key)}
          </label>)}
          <label>Fuel
            <select value={form.fuelType ?? ''} {...validity('fuelType')} onChange={(event) => set('fuelType', FUEL_TYPES.find((item) => item === event.target.value) ?? null)}>
              <option value="">Choose fuel</option>{FUEL_TYPES.map((fuel) => <option key={fuel} value={fuel}>{fuel === 'cng' ? 'CNG' : fuel[0].toUpperCase() + fuel.slice(1)}</option>)}
            </select>
            {fieldError('fuelType')}
          </label>
          <label>Transmission
            <select value={form.transmission ?? ''} {...validity('transmission')} onChange={(event) => set('transmission', TRANSMISSIONS.find((item) => item === event.target.value) ?? null)}>
              <option value="">Choose transmission</option><option value="manual">Manual</option><option value="automatic">Automatic</option>
            </select>
            {fieldError('transmission')}
          </label>
          <label>Asking price (₹)
            <input inputMode="decimal" value={form.askingPricePaise} placeholder="e.g. 525000" {...validity('askingPricePaise')} onChange={(event) => set('askingPricePaise', event.target.value)} />
            {fieldError('askingPricePaise')}
          </label>
        </div>
        <label>Condition claim <span className="listing-muted">Optional</span>
          <textarea value={form.conditionClaim ?? ''} maxLength={1000} rows={3} {...validity('conditionClaim')} onChange={(event) => set('conditionClaim', event.target.value)} />
          {fieldError('conditionClaim')}
        </label>
        <label>Description <span className="listing-muted">Optional</span>
          <textarea value={form.description ?? ''} maxLength={4000} rows={4} {...validity('description')} onChange={(event) => set('description', event.target.value)} />
          {fieldError('description')}
        </label>
        {suggestedDescription(form) && <>
          <button className="button button-secondary" type="button" onClick={() => setSuggest(!suggest)}>{suggest ? 'Hide suggestion' : 'Suggest a description'}</button>
          {suggest && <div className="listing-notice">
            <p>{suggestedDescription(form)}</p>
            <button className="button button-secondary" type="button" onClick={() => { set('description', suggestedDescription(form)); setSuggest(false); }}>Use this description</button>
          </div>}
        </>}
      </>}
      {step === 1 && <>
        <p>Choose one or more illustrative photos from the demo library. The first selection is the cover photo.</p>
        {fieldError('imagePaths')}
        <div className="listing-photo-grid">{LISTING_PHOTOS.map((photo) => (
          <label className="listing-photo-choice" key={photo.path}>
            <img src={photo.path} alt="" width="508" height="318" />
            <span><input type="checkbox" checked={form.imagePaths.includes(photo.path)} onChange={(event) =>
              set('imagePaths', event.target.checked ? [...form.imagePaths, photo.path] : form.imagePaths.filter((path) => path !== photo.path))}
            /> {photo.label}</span>
          </label>
        ))}</div>
      </>}
      {step === 2 && <>
        <p>Seller claim / Not verified. Indicate whether each record is available.</p>
        <div className="listing-field-grid">
          {checklistKeys.map((key) => <label key={key}>{CHECKLIST_LABELS[key]}
            <select value={form[key] === null ? '' : String(form[key])} {...validity(key)}
              onChange={(event) => set(key, event.target.value === '' ? null : event.target.value === 'true')}>
              <option value="">Choose Yes or No</option><option value="true">Yes</option><option value="false">No</option>
            </select>
            {fieldError(key)}
          </label>)}
        </div>
      </>}
      {step === 3 && <ListingFacts fields={fields} />}
    </fieldset>
    <div className="listing-actions">
      {step > 0 && <button className="button button-secondary" type="button" disabled={pending !== null} onClick={() => setStep(step - 1)}>Back</button>}
      <button className="button button-secondary" type="button" disabled={pending !== null || conflict} onClick={() => void save(false)}>
        {pending === 'save' ? 'Saving…' : listing?.status && listing.status !== 'draft' ? 'Save changes' : 'Save draft'}
      </button>
      <button className="button button-primary" type="submit" disabled={pending !== null || conflict}>
        {pending === 'submit' ? 'Submitting…' : step === steps.length - 1 ? 'Submit for review' : 'Continue'}
      </button>
    </div>
  </form>;
}

const actionLabels: Record<SellerAction, string> = {
  withdraw: 'Withdraw submission', pause: 'Pause listing', sold: 'Mark sold', archive: 'Archive listing',
};

function SellerActions({ listing, reload }: { listing: ListingDetail; reload: () => void }) {
  const actions = SELLER_ACTIONS.filter((action) => SELLER_TRANSITIONS[action].from.includes(listing.status));
  const [choice, setChoice] = useState<SellerAction>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const { load } = useAuth();

  async function confirm(action: SellerAction) {
    setPending(true);
    setError(undefined);
    try {
      await listingsApi.sellerAction(listing.id, listing.revision, action);
      setChoice(undefined);
      reload();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) void load();
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  if (!actions.length) return null;
  const conflict = error instanceof ApiError && error.status === 409;
  const dismiss = () => { setChoice(undefined); setError(undefined); };
  return <section className="listing-panel listing-stack">
    <h2>Listing actions</h2>
    <div className="listing-actions">{actions.map((action) =>
      <button type="button" key={action} className="button button-secondary" onClick={() => setChoice(action)}>{actionLabels[action]}</button>,
    )}</div>
    {choice && <ActionDialog title={actionLabels[choice]} onDismiss={dismiss} busy={pending}>
        <p>The listing status will change to {SELLER_TRANSITIONS[choice].to.replaceAll('_', ' ')}.</p>
        {choice === 'withdraw' && <p>The listing will leave the review queue. You can edit and resubmit it as a draft.</p>}
        {listing.status === 'published' && <p>The listing will be removed from public search. Existing activity remains in each participant’s workspace.</p>}
        {error !== undefined && <p className="auth-message" role="alert">{authErrorMessage(error)}</p>}
        <div className="listing-actions">
          <button type="button" className="button button-secondary" disabled={pending} onClick={dismiss}>Cancel</button>
          {conflict ? <button type="button" className="button button-secondary" onClick={reload}>Refresh listing</button>
            : <button type="button" className="button button-primary" disabled={pending} onClick={() => void confirm(choice)}>{pending ? 'Updating…' : actionLabels[choice]}</button>}
        </div>
      </ActionDialog>}
  </section>;
}

export function NewListing() {
  return <div className="listing-stack">
    <Link className="text-link" to="/seller/listings">Back to my listings</Link>
    <ListingHeading title="Create a listing"><p>Save a draft at any step. Submit when the vehicle details, photos and checklist are ready.</p></ListingHeading>
    <SellerForm />
  </div>;
}

export function SellerListing() {
  const { id = '' } = useParams();
  const { data, error, reload } = useListingQuery(id, listingsApi.sellerDetail);
  const { state } = useLocation();
  if (!data) return <div className="listing-stack">
    <Link className="text-link" to="/seller/listings">Back to my listings</Link>
    <ListingLoadState error={error} retry={reload} />
  </div>;
  const editable = EDITABLE_STATUSES.includes(data.status);
  return <div className="listing-stack">
    <Link className="text-link" to="/seller/listings">Back to my listings</Link>
    <ListingHeading title={data.title || 'Untitled draft'} action={<StatusBadge status={data.status} />}>
      {data.status === 'published' && <p>Pause this listing to edit its public details.</p>}
      {data.status === 'pending_review' && <p>This listing is waiting for an admin decision.</p>}
    </ListingHeading>
    {typeof state?.notice === 'string' && <p className="listing-notice" role="status">{state.notice}</p>}
    {(data.status === 'changes_requested' || data.status === 'rejected') && data.history[0]?.reason &&
      <div className="listing-notice"><strong>Review feedback</strong><p className="listing-reason">{data.history[0].reason}</p></div>}
    {editable ? <SellerForm key={`${data.id}:${data.revision}`} listing={data} reload={reload} />
      : <section className="listing-panel listing-stack"><h2>Vehicle details</h2><ListingFacts fields={data} /></section>}
    <SellerActions key={`${data.id}:${data.revision}`} listing={data} reload={reload} />
    <ListingHistory listing={data} />
    {data.status !== 'draft' && <EvidencePanel key={data.revision} id={data.id} owner />}
  </div>;
}
