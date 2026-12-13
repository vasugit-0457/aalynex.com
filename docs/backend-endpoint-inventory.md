# Backend endpoint compatibility inventory
Baseline: 13 December 2026. Read-only deployed source inspection plus targeted activity RPC migration.

## Legacy payment compatibility
| Endpoint | Live version | Behavior |
|---|---:|---|
| razorpay-order | 57 | Maintenance-only, POST 503, no provider/database writes |
| verify-payment | 51 | Maintenance-only, POST 503, no provider/database writes |
| create-subscription | 54 | Authenticated retired endpoint, 410 |
| razorpay-webhook | 51 | Compatibility alias for signed Premium webhook, not a project checkout endpoint |

Current main web checkout (js/payments.js) uses project-recover-v2, project-order-v2 and project-verify-v2. Creator Premium uses premium-subscribe, premium-verify, premium-manage and premium-cancel. Do not delete compatibility endpoints or change merchant webhook routes without mobile/older-client and provider configuration verification. The two maintenance-only sources are now tracked exactly as retrieved, not redeployed.

## Gateway JWT disabled (20 of 34 deployed endpoints)
| Endpoints | Authentication boundary observed |
|---|---|
| razorpay-order, verify-payment | Non-mutating maintenance stubs |
| premium-subscribe, premium-verify, premium-manage, premium-cancel | Shared endpoint wrapper calls Auth getUser(token) |
| premium-test-subscribe, premium-test-verify, premium-test-status, premium-test-cancel | Test shared wrapper uses Auth getUser(token); detailed test/live isolation review pending |
| create-subscription | Auth wrapper, retired |
| premium-webhook, razorpay-webhook, premium-test-webhook | Signed webhook handler; test uses separate named secret |
| project-payment-webhook-v2 | Body signature verification |
| project-payment-reconcile-v2 | Separate worker token comparison; scheduler previously observed inactive |
| get-s3-url, ai-suggest, thumb-suggest, ax-smart-finding-v1 | Explicit handler authentication documented in earlier patches #66, #59, #60; full current HTTP verification pending |

Gateway JWT being disabled does not alone establish unauthorized access. Fourteen other functions have gateway JWT enabled; this does not replace per-resource authorization. Do not flip gateway settings blindly, especially provider callbacks.

## RPC changes
Inventory query returned 22 authenticated-executable SECURITY DEFINER routines in public and aalynex_private, including intentional policy helpers. Added explicit NULL boolean rejection to axv8_set_active_chat and axv8_set_typing while preserving existing participant checks and explicit false cleanup. No role grants or JWT settings changed. 10 rolled-back production SQL checks; six isolated maintenance-stub method checks. Full privileged function body/authorization review, mobile/client compatibility, live HTTP and payment tests remain open.

## Outstanding
Full deployed-to-repository parity, current API usage telemetry, retirement approval, test/live provider config validation, remaining RPC review. No billing, webhook, or deployment configuration changed.
