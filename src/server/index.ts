import { Hono } from 'hono/tiny';
import { API_BASE, type ApiErrorResponse, type HealthResponse } from '../shared/contracts';
import { registerAuthRoutes } from './auth/routes';
import { AuthError } from './auth/security';
import type { WorkerEnv } from './env';
import { registerListingRoutes } from './listings/routes';
import { registerMarketplaceRoutes } from './listings/marketplace';
import { registerEnquiryRoutes } from './enquiries/routes';
import { registerShortlistRoutes } from './buyer/shortlist';
import { registerEvidenceRoutes } from './buyer/evidence';
import { registerCostRoutes } from './buyer/cost';
import { registerActivityRoutes } from './transactions/activities';
import { registerResolutionRoutes } from './transactions/resolution';

const app = new Hono<WorkerEnv>();

app.use('*', async (context, next) => {
  const requestId = crypto.randomUUID();
  context.set('requestId', requestId);
  context.header('X-Request-Id', requestId);
  context.header('Cache-Control', 'no-store');
  await next();
});

app.get(`${API_BASE}/health`, (context) => {
  return context.json<HealthResponse>({ status: 'ok', requestId: context.var.requestId });
});

registerAuthRoutes(app);
registerListingRoutes(app);
registerShortlistRoutes(app);
registerEvidenceRoutes(app);
registerCostRoutes(app);
registerActivityRoutes(app);
registerResolutionRoutes(app);
registerMarketplaceRoutes(app);
registerEnquiryRoutes(app);

app.notFound((context) => {
  return context.json<ApiErrorResponse>({
    error: { code: 'NOT_FOUND', message: 'API route not found.', requestId: context.var.requestId },
  }, 404);
});

app.onError((error, context) => {
  if (error instanceof AuthError) {
    return context.json<ApiErrorResponse>({
      error: { code: error.code, message: error.message, requestId: context.var.requestId, fieldErrors: error.fieldErrors },
    }, error.status);
  }
  console.error({ requestId: context.var.requestId, errorType: error.name });
  return context.json<ApiErrorResponse>({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Temporarily unavailable.',
      requestId: context.var.requestId,
    },
  }, 500);
});

export default app;
