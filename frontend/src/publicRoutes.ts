const cleanPortalPaths = /^\/(?:catalogue|help|book\/[a-zA-Z0-9_-]{1,128})$/;

export function portalRoute({pathname, search, hash}: Pick<Location, 'pathname' | 'search' | 'hash'>){
 if(hash.startsWith('#/'))return hash.slice(1);
 if(cleanPortalPaths.test(pathname))return pathname+search;
 return '/library';
}

export function publicPortalHref(route:string){
 const normalized=route.startsWith('#/')?route.slice(1):route;
 if(normalized==='/library')return '/';
 return cleanPortalPaths.test(normalized.split('?')[0])?normalized:'#'+normalized;
}
