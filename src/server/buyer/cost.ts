import { bodyLimit } from 'hono/body-limit';
import type { Hono } from 'hono/tiny';
import { API_BASE } from '../../shared/contracts';
import { OWNERSHIP_RULES_VERSION, type OwnershipEstimate, type OwnershipInputs } from '../../shared/buyerTools';
import { AuthError, jsonObject, requireOrigin } from '../auth/security';
import { requireRole } from '../auth/sessions';
import type { WorkerEnv } from '../env';

export function registerCostRoutes(app: Hono<WorkerEnv>) {
  app.post(`${API_BASE}/tools/ownership-cost`, bodyLimit({ maxSize: 4096 }), async (context) => {
    requireOrigin(context);
    await requireRole(context, 'buyer');
    const body = await jsonObject(context);
    const errors: Record<string, string> = {};
    function numeric(key: keyof OwnershipInputs, min: number, max: number, integer = true) {
      const value = body[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || (integer && !Number.isSafeInteger(value)) || value < min || value > max) {
        errors[key] = `Enter a value between ${min} and ${max}.`;
        return 0;
      }
      return value;
    }
    const energy = body.energy === 'electric' ? 'electric' : 'fuel';
    if (body.energy !== 'fuel' && body.energy !== 'electric') errors.energy = 'Choose fuel or electric.';
    const input: OwnershipInputs = {
      energy, distanceKm: numeric('distanceKm', 0, 200_000), efficiency: numeric('efficiency', 0.1, 200, false),
      energyPricePaise: numeric('energyPricePaise', 0, 100_000),
      insurancePaise: numeric('insurancePaise', 0, 100_000_000),
      maintenancePaise: numeric('maintenancePaise', 0, 100_000_000), otherPaise: numeric('otherPaise', 0, 100_000_000),
    };
    if (Object.keys(errors).length) throw new AuthError(422, 'INVALID_COST', 'Check the cost assumptions.', errors);
    const energyCostPaise = Math.round(input.distanceKm / input.efficiency * input.energyPricePaise);
    const annualPaise = energyCostPaise + input.insurancePaise + input.maintenancePaise + input.otherPaise;
    return context.json<OwnershipEstimate>({ ...input, energyCostPaise, annualPaise, monthlyPaise: Math.round(annualPaise / 12),
      calculatedAt: new Date().toISOString(), rulesVersion: OWNERSHIP_RULES_VERSION });
  });
}
