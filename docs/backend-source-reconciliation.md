# Backend source and migration reconciliation — stage 1
Baseline 13 December 2026, main 84df0cea5cf56b2f3ba64aedae2ccb0122e81ed9. Read-only production inventory.

## Deployed functions
34 deployed functions; 14 entrypoint directories present in baseline main. Presence is not proof of exact source parity. Three individually reviewed, standalone billing entrypoints are recovered from the deployed sources in this patch; no deployment or configuration change.
| Function | Live version | Gateway JWT | Source state |
|---|---:|---|---|
| ai-suggest | 50 | false | Entrypoint existed; exact parity not established |
| ax-smart-finding-v1 | 2 | false | Entrypoint existed; exact parity not established |
| content-ai-generate | 15 | true | Missing in baseline; recovery pending |
| content-ai-v6-premium-generate | 15 | true | Missing in baseline; recovery pending |
| content-ai-v6-premium-workspace | 15 | true | Missing in baseline; recovery pending |
| content-ai-workspace | 15 | true | Missing in baseline; recovery pending |
| create-subscription | 54 | false | Missing in baseline; recovery pending |
| get-s3-url | 56 | false | Entrypoint existed; exact parity not established |
| mobile-project-media-v1 | 10 | true | Entrypoint existed; exact parity not established |
| premium-cancel | 30 | false | Missing in baseline; recovery pending |
| premium-manage | 30 | false | Missing in baseline; recovery pending |
| premium-subscribe | 51 | false | Missing in baseline; recovery pending |
| premium-test-cancel | 32 | false | Missing in baseline; recovery pending |
| premium-test-status | 32 | false | Missing in baseline; recovery pending |
| premium-test-subscribe | 32 | false | Missing in baseline; recovery pending |
| premium-test-verify | 32 | false | Missing in baseline; recovery pending |
| premium-test-webhook | 32 | false | Missing in baseline; recovery pending |
| premium-verify | 37 | false | Missing in baseline; recovery pending |
| premium-webhook | 49 | false | Missing in baseline; recovery pending |
| project-billing-operator-approve-v1 | 2 | true | Recovered in stage 1 |
| project-billing-readiness-v1 | 7 | true | Recovered in stage 1 |
| project-billing-review-request-v1 | 2 | true | Recovered in stage 1 |
| project-media-v2 | 15 | true | Entrypoint existed; exact parity not established |
| project-order-test-v3 | 9 | true | Missing in baseline; recovery pending |
| project-order-v2 | 31 | true | Entrypoint existed; exact parity not established |
| project-payment-reconcile-v2 | 27 | false | Entrypoint existed; exact parity not established |
| project-payment-webhook-v2 | 30 | false | Entrypoint existed; exact parity not established |
| project-recover-v2 | 27 | true | Entrypoint existed; exact parity not established |
| project-verify-v2 | 27 | true | Entrypoint existed; exact parity not established |
| razorpay-order | 57 | false | Entrypoint existed; exact parity not established |
| razorpay-webhook | 51 | false | Missing in baseline; recovery pending |
| send-email | 58 | true | Entrypoint existed; exact parity not established |
| thumb-suggest | 45 | false | Entrypoint existed; exact parity not established |
| verify-payment | 51 | false | Entrypoint existed; exact parity not established |

## Migration history
64 applied history versions, 39 repository SQL files, 32 applied versions without matching filename, 7 repository-only versions. A filename match does not prove statement equality. Historical exact SQL recovered for 11 of the 32 as non-executable text in docs/migration-history-archive; 21 still need reviewed statement recovery. None of the archive files should be replayed; they describe historical permissions, some superseded by newer protections. Do not automatically move them into supabase/migrations or run migration repair until alternate versions, baseline and dependencies are reconciled.
| Applied version missing matching migration filename | Recorded name | Archive |
|---|---|---|
| 20261110144349 | ax_manual_premium_grants_v2_20261110 | Pending review |
| 20261111172655 | ax_v85_private_legacy_delivery_link_table | Pending review |
| 20261112085235 | ax_project_billing_review_requests_v1 | Pending review |
| 20261112090954 | ax_operator_approve_project_billing_v1 | Pending review |
| 20261112125924 | ax_new_project_verified_delivery_checkout_v1 | Pending review |
| 20261112133933 | ax_all_age_scoped_deliveries_auto_checkout_v2 | Pending review |
| 20261112135850 | ax_auto_checkout_pending_review_compatibility_v1 | Pending review |
| 20261116053541 | axv10_playstore_safety_requests | Pending review |
| 20261116053604 | axv10_blocked_chat_guard | Pending review |
| 20261116054910 | axv10_policy_acceptance | Pending review |
| 20261116055232 | axv10_block_peer_guard_conversation_based | Pending review |
| 20261117095704 | block_unauthenticated_profiles_read | Exact stored statement array archived |
| 20261117095835 | add_authenticated_own_phone_reader | Exact stored statement array archived |
| 20261117101154 | restrict_authenticated_profiles_to_nonprivate_fields | Exact stored statement array archived |
| 20261117102007 | harden_public_freelancer_views_with_invoker_rls | Exact stored statement array archived |
| 20261117102639 | limit_anonymous_projects_to_public_stats_inputs | Exact stored statement array archived |
| 20261117103440 | prepare_public_freelancer_stats_for_private_projects | Pending review |
| 20261117104954 | enforce_participant_only_project_reads | Pending review |
| 20261117112637 | pin_search_path_on_10_public_functions | Exact stored statement array archived |
| 20261117115449 | restrict_anon_privileged_functions_and_scope_admin_policies | Pending review |
| 20261117153222 | remove_public_rpc_execute_on_trigger_only_functions | Exact stored statement array archived |
| 20261117153712 | convert_admin_role_helpers_to_security_invoker | Exact stored statement array archived |
| 20261117154311 | make_chat_membership_function_security_invoker | Exact stored statement array archived |
| 20261117154732 | revoke_unsafe_bulk_table_privileges_from_client_roles | Exact stored statement array archived |
| 20261117155231 | use_caller_rls_for_finance_marketing_role_checks | Exact stored statement array archived |
| 20261117163303 | ax_chat_v2_optional_receipts_and_project_scoped_presence | Pending review |
| 20261118050922 | add_chat_v2_same_conversation_reply_reference | Pending review |
| 20261118060218 | secure_auth_profile_identity_and_creator_freelancer_role | Pending review |
| 20261118082707 | lock_profile_creator_freelancer_role_and_identity | Pending review |
| 20261118110759 | ax_open_market_first_accept_20261118 | Pending review |
| 20261118110911 | ax_open_market_notification_resilience_20261118 | Pending review |
| 20261118120254 | ax_smart_finding_v1_user_cache | Pending review |

Repository-only versions (potential alternate historical names; equivalence not established):
- `supabase/migrations/202610210101_project_payment_v2.sql`
- `supabase/migrations/202610210102_project_payment_recovery_v2.sql`
- `supabase/migrations/202611170201_ax_chat_v2_optional_receipts_presence.sql`
- `supabase/migrations/202611180930_add_chat_reply_target.sql`
- `supabase/migrations/202611181500_secure_profile_identity_and_role.sql`
- `supabase/migrations/202611181616_open_market_first_accept.sql`
- `supabase/migrations/202611181710_open_market_notification_resilience.sql`

## Safety and verification
Public repository: only reviewed code/SQL without literal credentials or customer data is restored. No secrets, provider responses, user records or environment values exported. Archived statements are for provenance, not fresh install scripts. Full rebuild from empty database, live-to-repo byte parity for existing functions, all missing shared dependencies, migration repair and body-level RPC authorization review remain pending. Supabase migration fetch documentation consulted; changelog was inaccessible. No production changes.

## Stage 2 update — 13 December 2026

- Seven additional deployed entrypoints restored exactly: premium-subscribe, premium-verify, premium-manage, premium-cancel, premium-webhook, razorpay-webhook, create-subscription. Three shared live dependencies restored; shared content identical across the inspected live bundles. No existing shared project-payment files overwritten.
- Current entrypoint coverage: 24/34; ten missing (five Premium test endpoints, four Content AI endpoints, project-order-test-v3). Test Premium bundles were inspected but intentionally not committed to this public repository because a shared module embeds a test account identifier. Do not publish the identifier or redeploy a modified test bundle without configuration review.
- Remaining 21 unmatched historical statement arrays recovered into non-executable JSON archive `docs/migration-history-archive/20261110-18-remaining-statements.json`. With Stage 1, all 32 unmatched live history records are archived and verified against stored SQL. The 32 version-filename gaps and seven repo-only versions are still unresolved in the executable migration directory. No replay or migration repair performed.
- Verification: ten recovered source files matched their deployed counterparts, 21 newly archived history records matched stored statement arrays, executable migration directory unchanged. This is source/provenance verification, not runtime testing. Existing provider credentials, configuration and deployed functions unchanged. Supabase changelog inaccessible; official documentation search consulted. Full rebuild, exact parity of previously tracked functions, migration repair, and privileged RPC review still pending.

## Stage 3 update — 13 December 2026

Four Content AI entrypoints recovered from deployed version 15. The two legacy functions share one implementation, and the two V6 Premium functions share a different implementation under the same deployed relative filename. Store the exact shared implementations as `_shared/content-ai-legacy.ts` and `_shared/content-ai-v6-premium.ts`; each recovered entrypoint changes only its single relative shared-module import. Both families remain separate. No previously tracked file modified. These are repository source recoveries, not deployments.

Current coverage: 28/34 deployed entrypoint directories. Six missing: five Premium test functions (hardcoded test-account identifier in shared runtime) and project-order-test-v3 (hardcoded approved test-project identifier). Neither identifier nor those bundles are published. Future recovery requires an approved private archive or moving the identifiers into explicitly configured server-only environment variables, preserving the test-only allowlist and failing closed when absent. No live or test payment settings changed. No credentials or account/project identifiers exported in this stage; heuristic screening is not a comprehensive secret audit.

### Historical filename reconciliation

All 32 unmatched live history records remain archived. Five of the seven repository-only versions have a plausible counterpart; four exact SQL matches and one related but non-identical file:

| Repository filename | Recorded live version | Comparison |
|---|---|---|
| 202611170201_ax_chat_v2_optional_receipts_presence.sql | 20261117163303 | Exact text |
| 202611180930_add_chat_reply_target.sql | 20261118050922 | Related, not exact; repository wraps FK/trigger creation in existence checks |
| 202611181500_secure_profile_identity_and_role.sql | 20261118060218 | Exact text |
| 202611181616_open_market_first_accept.sql | 20261118110759 | Exact text |
| 202611181710_open_market_notification_resilience.sql | 20261118110911 | Exact text |
| 202610210101_project_payment_v2.sql | Not established | Review pending |
| 202610210102_project_payment_recovery_v2.sql | Not established | Review pending |

No filenames renamed, migrations replayed or remote history repaired. Exact matches establish provenance, not safe replay order. A fresh isolated rebuild and migration-plan review are still required. Live reply-validation function inspected: SECURITY INVOKER, fixed search path and no client EXECUTE grants; not a full privileged function review.

Verification: four entrypoints matched after reversing only the import rename; two shared modules matched exactly; four historical SQL text matches and one non-identical comparison; existing repository blobs and executable migration folder unchanged before documentation updates. No provider calls, live runtime, build or full regression testing. Changelog fetch unavailable; official documentation search consulted.
