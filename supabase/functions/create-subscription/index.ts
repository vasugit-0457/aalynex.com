// Retired unsafe free-entitlement endpoint. Does not create any billing rows.
import { endpoint } from '../_shared/premium-runtime.ts';
import { HttpError } from '../_shared/premium-core.ts';
Deno.serve(endpoint(async () => {
  throw new HttpError(410, 'This endpoint is retired. Use the verified Premium checkout flow.');
}));
