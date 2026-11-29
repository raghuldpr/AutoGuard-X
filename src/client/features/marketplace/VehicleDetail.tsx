import { CarFront, ChevronLeft, ChevronRight, MapPin } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { ApiError, marketplaceApi } from '../../lib/api';
import { ListingLoadState, priceLabel, SellerClaims, useListingQuery, VehicleSpecs } from '../listings/ListingViews';
import { ContactSeller } from '../enquiries/ContactSeller';
import { CompareLink, ListingShortlist } from '../buyer/Shortlist';
import { BuyerEvidence } from '../buyer/EvidenceTools';
import { ListingTransactions } from '../transactions/ListingActions';
import { VehicleHistoryChecks } from '../../components/VehicleHistoryChecks';

const date = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

function VehicleGallery({ title, photos }: { title: string; photos: string[] }) {
  const [active, setActive] = useState(0);
  const swipe = useRef<{ x: number; y: number; id: number }>(null);
  function advance(direction: number) {
    setActive((current) => (current + direction + photos.length) % photos.length);
  }
  function swipeEnd(event: PointerEvent<HTMLImageElement>) {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== event.pointerId) return;
    const horizontal = event.clientX - start.x;
    const vertical = event.clientY - start.y;
    if (Math.abs(horizontal) >= 48 && Math.abs(horizontal) > Math.abs(vertical)) advance(horizontal < 0 ? 1 : -1);
  }
  return <figure className="market-gallery" aria-label="Vehicle photos">
    <div className="market-gallery-main">
      {photos.length > 0 ? <img src={photos[active]} alt={`Illustrative photo ${active + 1} of ${title}`}
        width="508" height="318" fetchPriority="high" draggable={false}
        onPointerDown={(event) => {
          if (photos.length < 2 || !event.isPrimary || event.button !== 0) return;
          swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerUp={swipeEnd} onPointerCancel={() => { swipe.current = null; }} /> : <div className="vehicle-photo-missing">
        <CarFront size={32} aria-hidden="true" /> No photos available
      </div>}
      {photos.length > 1 && <div className="market-gallery-buttons">
        <button type="button" className="button button-secondary" aria-label="Previous photo" onClick={() => advance(-1)}><ChevronLeft size={21} aria-hidden="true" /></button>
        <button type="button" className="button button-secondary" aria-label="Next photo" onClick={() => advance(1)}><ChevronRight size={21} aria-hidden="true" /></button>
      </div>}
    </div>
    {photos.length > 1 && <div className="market-gallery-thumbnails">
      {photos.map((photo, index) => <button key={photo} type="button" aria-pressed={index === active}
        onClick={() => setActive(index)} aria-label={`Show photo ${index + 1}`}>
        <img src={photo} alt="" width="508" height="318" />
      </button>)}
    </div>}
    {photos.length > 0 && <figcaption>Illustrative demo photos</figcaption>}
  </figure>;
}

export function VehicleDetail() {
  const { slug = '' } = useParams();
  const { state } = useLocation();
  const { data: listing, error, reload } = useListingQuery(slug, marketplaceApi.detail);
  const unavailable = error instanceof ApiError && error.status === 404;
  const search = typeof state?.browseSearch === 'string' ? state.browseSearch : '';
  return <section className="container content-section listing-stack market-detail">
    <Link className="text-link market-back" to={{ pathname: '/cars', search }}
      state={{ marketplaceTrail: state?.marketplaceTrail }}><ChevronLeft size={19} aria-hidden="true" /> Back to browse cars</Link>
    {!listing ? unavailable
      ? <div className="listing-panel listing-stack">
        <h1>Listing unavailable</h1>
        <p>This vehicle is no longer available to browse.</p>
      </div>
      : <ListingLoadState error={error} retry={reload} />
      : <>
        <header className="section-heading market-detail-heading">
          <div>
            <h1>{listing.title}</h1>
            <p className="market-location"><MapPin size={18} aria-hidden="true" /> {listing.city}, {listing.stateCode}</p>
          </div>
          <div className="market-detail-price"><span>Asking price</span><strong>{priceLabel(listing.askingPricePaise)}</strong></div>
        </header>
        <div className="market-detail-layout">
          <VehicleGallery key={listing.id} title={listing.title} photos={listing.imagePaths} />
          <div className="listing-stack">
            <section className="listing-panel listing-stack">
              <h2>Vehicle details</h2>
              <p className="listing-muted">Seller-provided details</p>
              <VehicleSpecs fields={listing} />
            </section>
            <section className="listing-panel listing-stack">
              <h2>Seller</h2>
              <p>{listing.seller.businessName || (listing.seller.type === 'dealer' ? 'Dealer' : 'Private seller')}</p>
              <span className="listing-status">Seller unverified</span>
              <p className="listing-muted">Listed {date.format(new Date(listing.publishedAt))}</p>
              <ContactSeller key={listing.id} listing={listing} />
              <ListingShortlist key={listing.id} id={listing.id} />
              <CompareLink />
            </section>
          </div>
        </div>
        <section className="listing-panel listing-stack">
          <h2>Seller claims and records</h2>
          <SellerClaims fields={listing} />
        </section>
        <VehicleHistoryChecks />
        <BuyerEvidence key={listing.id} id={listing.id} energy={listing.fuelType} />
        <ListingTransactions key={listing.id} id={listing.id} />
      </>}
  </section>;
}
