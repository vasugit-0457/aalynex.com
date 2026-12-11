# Project media write-once rollout

The new browser helper is integrated but `AX_PROJECT_WRITE_ONCE` is deliberately false. Existing clients continue using their prior upload contract. Do not enable the flag in production until real AWS verification succeeds.

## Before enabling
- Inspect the existing S3 bucket CORS rules in AWS. Preserve existing rules and origins; for the approved Aalynex web origins and PUT requests, ensure the matching rule allows both Content-Type and If-None-Match headers (or an existing wildcard that already permits them).
- In a staging or isolated test setup using the actual signer and S3 configuration, obtain a fresh writeOnce:true authorization for a disposable object. Verify the returned header is If-None-Match: * and the signed-header list contains if-none-match. Do not log or share the presigned URL.
- Perform the PUT from the real browser origin. Confirm success. Repeat the same PUT within the URL validity period with the same conditional header; expect 412, not successful replacement. Also test an expired authorization, missing header, network interruption, and a fresh authorization on manual retry.
- Test watermarked preview plus original delivery and ordinary chat upload, including message retry without re-uploading confirmed objects. Verify creator checkout and download after the normal test payment workflow. Test mobile separately; its client is not changed here.
- Use only disposable test files, not existing project files or real payments. Clean up disposable test objects through the approved storage administration process.

## Activation and rollback
After successful verification, enable AX_PROJECT_WRITE_ONCE in js/ax-project-upload.js, bump its index.html cache version, and deploy through the normal review process. The browser must never silently fall back to an unconditional PUT when conditional mode is selected. Roll back the flag and cache version if legitimate uploads fail before bucket-wide enforcement; do not bypass a bucket policy to make a client work.

Full immutability also requires a reviewed AWS bucket policy covering the applicable write/delete paths, old clients, already-issued URLs, object versions, and other principals. Do not enable blanket policy enforcement until every affected uploader is compatible. Creator source files still use the separate legacy signer and are outside this client rollout.

AWS references:
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html
- https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutBucketCors.html
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes-enforce.html
