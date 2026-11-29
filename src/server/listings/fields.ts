import { FUEL_TYPES, LISTING_PHOTOS, TRANSMISSIONS, type ListingFields } from '../../shared/listings';
import { AuthError } from '../auth/security';

export const listingColumns = {
  title: 'title', make: 'make', model: 'model', variant: 'variant',
  manufactureYear: 'manufacture_year', registrationYear: 'registration_year',
  fuelType: 'fuel_type', transmission: 'transmission', odometerKm: 'odometer_km',
  ownerCount: 'owner_count', city: 'city', stateCode: 'state_code',
  askingPricePaise: 'asking_price_paise', description: 'description', conditionClaim: 'condition_claim',
  rcAvailable: 'rc_available', insuranceAvailable: 'insurance_available', serviceRecordAvailable: 'service_record_available',
} as const satisfies Record<Exclude<keyof ListingFields, 'imagePaths'>, string>;

export const listingKeys = Object.keys(listingColumns) as (keyof typeof listingColumns)[];
const checklist = ['rcAvailable', 'insuranceAvailable', 'serviceRecordAvailable'] as const;
const required = [
  'title', 'make', 'model', 'manufactureYear', 'fuelType', 'transmission', 'odometerKm', 'city',
  'stateCode', 'askingPricePaise', ...checklist,
] as const;

export function assertComplete(fields: ListingFields) {
  const errors: Record<string, string> = {};
  for (const key of required) {
    if (fields[key] === null) errors[key] = checklist.some((item) => item === key) ? 'Choose Yes or No.' : 'This field is required.';
  }
  if (!fields.imagePaths.length) errors.imagePaths = 'Select at least one of the demo photos.';
  if (Object.keys(errors).length) throw new AuthError(422, 'LISTING_INCOMPLETE', 'Complete the required fields before submitting.', errors);
}

export function cleanFields(input: Record<string, unknown>, previous?: ListingFields): ListingFields {
  if (Object.keys(input).some((key) => key !== 'imagePaths' && !Object.hasOwn(listingColumns, key))) {
    throw new AuthError(400, 'INVALID_INPUT', 'This request contains an unsupported listing field.');
  }
  const errors: Record<string, string> = {};
  const value = (key: keyof ListingFields) => Object.hasOwn(input, key) ? input[key] : previous?.[key] ?? null;
  function text(key: keyof ListingFields, length: number) {
    const inputValue = value(key);
    if (inputValue === null) return null;
    if (typeof inputValue !== 'string' || inputValue.length > length || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(inputValue)) {
      errors[key] = `Enter text up to ${length} characters.`;
      return null;
    }
    return inputValue.trim() || null;
  }
  function number(key: keyof ListingFields, min: number, max: number) {
    const inputValue = value(key);
    if (inputValue === null) return null;
    if (typeof inputValue !== 'number' || !Number.isSafeInteger(inputValue) || inputValue < min || inputValue > max) {
      errors[key] = key === 'askingPricePaise' ? 'Enter a positive INR price with up to two decimal places.'
        : `Enter a whole number from ${min} to ${max}.`;
      return null;
    }
    return inputValue;
  }
  function choice<T extends string>(key: keyof ListingFields, allowed: readonly T[]) {
    const inputValue = value(key);
    if (inputValue === null) return null;
    const match = allowed.find((item) => item === inputValue);
    if (!match) errors[key] = 'Choose one of the available options.';
    return match ?? null;
  }
  function flag(key: (typeof checklist)[number]) {
    const inputValue = value(key);
    if (typeof inputValue === 'boolean' || inputValue === null) return inputValue;
    errors[key] = 'Choose Yes or No.';
    return null;
  }
  const maxYear = new Date().getUTCFullYear() + 1;
  const manufactureYear = number('manufactureYear', 1900, maxYear);
  const registrationYear = number('registrationYear', 1900, maxYear);
  if (manufactureYear !== null && registrationYear !== null && registrationYear < manufactureYear) {
    errors.registrationYear = 'Registration year must be the manufacture year or later.';
  }
  const stateCode = text('stateCode', 2)?.toUpperCase() ?? null;
  if (stateCode && !/^[A-Z]{2}$/.test(stateCode)) errors.stateCode = 'Enter a two-letter state code.';
  const paths = value('imagePaths') ?? [];
  const imagesValid = Array.isArray(paths) && paths.length <= LISTING_PHOTOS.length
    && new Set(paths).size === paths.length && paths.every((path) => LISTING_PHOTOS.some((photo) => photo.path === path));
  if (!imagesValid) errors.imagePaths = 'Choose distinct photos from the demo photo library.';
  const cleaned: ListingFields = {
    title: text('title', 160), make: text('make', 80), model: text('model', 80), variant: text('variant', 80),
    manufactureYear, registrationYear, fuelType: choice('fuelType', FUEL_TYPES),
    transmission: choice('transmission', TRANSMISSIONS), odometerKm: number('odometerKm', 0, 2_000_000),
    ownerCount: number('ownerCount', 1, 99), city: text('city', 100), stateCode,
    askingPricePaise: number('askingPricePaise', 1, 999_999_999_999), description: text('description', 4000),
    conditionClaim: text('conditionClaim', 1000), rcAvailable: flag('rcAvailable'),
    insuranceAvailable: flag('insuranceAvailable'), serviceRecordAvailable: flag('serviceRecordAvailable'),
    imagePaths: imagesValid ? paths as string[] : [],
  };
  if (Object.keys(errors).length) throw new AuthError(422, 'INVALID_INPUT', 'Check the highlighted fields.', errors);
  return cleaned;
}

export function fieldBindings(fields: ListingFields) {
  return listingKeys.map((key) => {
    const field = fields[key];
    return typeof field === 'boolean' ? Number(field) : field;
  });
}
