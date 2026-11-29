import type { FeaturedVehicle } from '../../../shared/contracts';
import { VehicleCard } from '../../components/VehicleCard';
import featured from '../../generated/featured.json';

const vehicles: FeaturedVehicle[] = featured;

export function FeaturedGrid() {
  return (
    <div className="vehicle-grid">
      {vehicles.map((vehicle) => <VehicleCard key={vehicle.title} vehicle={vehicle} />)}
    </div>
  );
}
