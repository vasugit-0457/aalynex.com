// Compatibility endpoints share one implementation and transactional receipt ledger.
import { premiumWebhookHandler } from '../_shared/premium-webhook-handler.ts';
Deno.serve(premiumWebhookHandler);
