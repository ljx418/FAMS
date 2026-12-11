export function browserAllowed(url,method,origin,files){
 if(url.origin!==origin||!['GET','HEAD'].includes(method))return false;
 if(['/','/research-development','/strategy-research/us-index'].includes(url.pathname))return !url.search;
 if(!url.search&&files.has(url.pathname.slice(1)))return true;
 return /^\/api\/qqq-fixed\/(identity|dashboard|cohorts|cohort|report|account\/[a-f0-9]{64})$/.test(url.pathname)||/^\/qqq-fixed\/(preview\.html|dashboard\.json|cohorts\.json|assets\/[A-Za-z0-9_.-]+|figures\/[A-Za-z0-9_.-]+\.svg|accounts\/[a-f0-9]{64}\.json\.gz)$/.test(url.pathname);
}
