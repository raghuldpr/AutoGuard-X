import { CarFront, Fuel, Gauge, MapPin } from 'lucide-react';
import { Link } from 'react-router';
import type { FeaturedVehicle } from '../../shared/contracts';

const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});
const distance = new Intl.NumberFormat('en-IN');

export function VehicleCard({ vehicle, href, linkState }: {
  vehicle: Omit<FeaturedVehicle, 'image'> & { image: string | null };
  href?: string;
  linkState?: unknown;
}) {
  return (
    <article className="vehicle-card">
      <div className="vehicle-image">
        {vehicle.image ? <img src={vehicle.image} alt={`Illustration of a ${vehicle.title}`} loading="lazy" decoding="async" width="508" height="318" />
          : <div className="vehicle-photo-missing"><CarFront size={24} aria-hidden="true" /> No photo available</div>}
      </div>
      <div className="vehicle-body">
        <div className="vehicle-heading">
          <div>
            <p className="vehicle-year">{vehicle.year}</p>
            <h3>{href ? <Link className="vehicle-card-link" to={href} state={linkState}>{vehicle.title}</Link> : vehicle.title}</h3>
          </div>
          <p className="vehicle-price">{currency.format(vehicle.pricePaise / 100)}</p>
        </div>
        <ul className="vehicle-specs">
          <li><Gauge size={16} aria-hidden="true" />{distance.format(vehicle.odometerKm)} km</li>
          <li><Fuel size={16} aria-hidden="true" /><span className="capitalize">{vehicle.fuel}</span></li>
          <li className="capitalize">{vehicle.transmission}</li>
        </ul>
        <div className="vehicle-location"><MapPin size={16} aria-hidden="true" />{vehicle.city}</div>
      </div>
    </article>
  );
}
