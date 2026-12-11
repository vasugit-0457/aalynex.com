// Staged rollout: enable only after real S3 conditional PUT and CORS checks.
// Never fall back to an unconditional PUT when the conditional mode is selected.
const AX_PROJECT_WRITE_ONCE = false;
function axProjectUploadRequest(body,writeOnce) {
  return writeOnce?{...body,writeOnce:true}:body;
}
function axProjectUploadHeaders(data,mime,writeOnce) {
  const headers={'Content-Type':mime};
  if(!writeOnce)return headers;
  if(data?.uploadHeaders?.['If-None-Match']!=='*')throw Error('Write-once upload authorization missing. Retry after refreshing.');
  let url;
  try{url=new URL(data.uploadUrl);}catch(_){throw Error('Invalid write-once upload authorization.');}
  if(url.protocol!=='https:'||!url.searchParams.get('X-Amz-SignedHeaders')?.split(';').includes('if-none-match'))
    throw Error('Write-once upload condition is not signed.');
  headers['If-None-Match']='*';
  return headers;
}
async function axProjectUploadPut(data,file,mime,writeOnce,signal) {
  const headers=axProjectUploadHeaders(data,mime,writeOnce);
  let result;
  try {
    result=await fetch(data.uploadUrl,{method:'PUT',body:file,headers,...(signal?{signal}:{})});
  } catch(e) {
    if(e?.name==='AbortError')throw e;
    throw Error('Upload not confirmed. Retry with fresh authorization; the previous upload may have reached storage.');
  }
  if(result.ok)return;
  if(result.status===412)throw Error('Storage object already exists. Upload not confirmed; retry with fresh authorization.');
  if(result.status===409)throw Error('Storage write conflict. Retry with fresh authorization.');
  if(result.status===401||result.status===403)throw Error('Upload authorization expired or was denied. Retry with fresh authorization.');
  throw Error('Storage upload not confirmed ('+result.status+'). Retry with fresh authorization.');
}
