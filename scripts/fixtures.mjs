const variants = [
  {
    make: 'Aster', model: 'Metro', variant: 'ZX', year: 2021,
    odometerKm: 36500, fuel: 'petrol', transmission: 'manual',
    city: 'Chennai', stateCode: 'TN', pricePaise: 54800000, image: '/images/aster-metro.webp',
  },
  {
    make: 'Kestrel', model: 'Trail', variant: 'S', year: 2022,
    odometerKm: 28100, fuel: 'diesel', transmission: 'automatic',
    city: 'Bengaluru', stateCode: 'KA', pricePaise: 82500000, image: '/images/kestrel-trail.webp',
  },
  {
    make: 'Sable', model: 'Crest', variant: 'V', year: 2020,
    odometerKm: 45200, fuel: 'petrol', transmission: 'automatic',
    city: 'Coimbatore', stateCode: 'TN', pricePaise: 67300000, image: '/images/sable-crest.webp',
  },
];

const states = [
  'published', 'draft', 'pending_review', 'changes_requested',
  'rejected', 'paused', 'sold', 'archived',
];

export const demoUsers = [
  { id: 'demo-buyer', displayName: 'Demo Buyer', roles: ['buyer'] },
  { id: 'demo-seller', displayName: 'Demo Seller', roles: ['seller'] },
  { id: 'demo-seller-two', displayName: 'Demo Buyer and Seller', roles: ['buyer', 'seller'] },
  { id: 'demo-admin', displayName: 'Demo Admin', roles: ['admin'] },
];

const lifecycleListings = states.flatMap((status, groupIndex) =>
  variants.map((variant, variantIndex) => {
    const sequence = groupIndex + 1;
    const slug = `${variant.make}-${variant.model}-demo-${sequence}`.toLowerCase();
    return {
      ...variant,
      id: slug,
      slug,
      status,
      sellerId: variantIndex === 1 ? 'demo-seller-two' : 'demo-seller',
      title: `${variant.make} ${variant.model} ${variant.variant}`,
      pricePaise: variant.pricePaise - groupIndex * 1700000,
      odometerKm: variant.odometerKm + groupIndex * 2800,
      serviceRecordAvailable: Number(variantIndex !== 1),
    };
  }),
);

const additionalPublicListings = [
  [0, 'Touring', 2023, 17200, 'petrol', 'automatic', 'Hyderabad', 'TS', 68900000],
  [1, 'Adventure', 2024, 13400, 'diesel', 'manual', 'Pune', 'MH', 96500000],
  [2, 'Comfort', 2021, 41900, 'petrol', 'manual', 'Chennai', 'TN', 58500000],
  [0, 'Eco', 2020, 53100, 'cng', 'manual', 'Pune', 'MH', 41900000],
  [1, 'Urban', 2023, 21900, 'hybrid', 'automatic', 'Bengaluru', 'KA', 112900000],
  [2, 'Executive', 2022, 32000, 'petrol', 'automatic', 'Hyderabad', 'TS', 78900000],
  [0, 'City', 2019, 60700, 'petrol', 'manual', 'Coimbatore', 'TN', 35900000],
  [1, 'Summit', 2021, 46900, 'diesel', 'automatic', 'Chennai', 'TN', 82500000],
  [2, 'Aero', 2024, 14900, 'electric', 'automatic', 'Bengaluru', 'KA', 119900000],
  [0, 'Sport', 2022, 28400, 'petrol', 'automatic', 'Chennai', 'TN', 62900000],
  [1, 'Base', 2020, 51400, 'diesel', 'manual', 'Coimbatore', 'TN', 71900000],
  [2, 'Select', 2019, 64700, 'cng', 'manual', 'Pune', 'MH', 47900000],
].map(([base, variant, year, odometerKm, fuel, transmission, city, stateCode, pricePaise]) => {
  const { make, model, image } = variants[base];
  const slug = `${make}-${model}-${variant}-demo`.toLowerCase();
  return {
    id: slug, slug, title: `${make} ${model} ${variant}`, make, model, variant, year, odometerKm,
    fuel, transmission, city, stateCode, pricePaise, image, status: 'published',
    sellerId: base === 1 ? 'demo-seller-two' : 'demo-seller', serviceRecordAvailable: Number(base !== 1),
  };
});

export const demoListings = [...lifecycleListings, ...additionalPublicListings];

export const featuredVehicles = lifecycleListings.filter((vehicle) => vehicle.status === 'published')
  .map(({ title, year, odometerKm, fuel, transmission, city, pricePaise, image }) =>
    ({ title, year, odometerKm, fuel, transmission, city, pricePaise, image }),
  );
