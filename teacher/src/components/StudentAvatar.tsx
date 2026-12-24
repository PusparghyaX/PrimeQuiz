import React, { useState } from 'react';
import { resolveMediaUrl } from '../api';
export const studentInitials=(name:string)=>name.trim().split(/\s+/).filter(w=>/[\p{L}\p{N}]/u.test(w[0]||'')).slice(0,2).map(w=>w[0]?.toUpperCase()||'').join('')||'?';
export function StudentAvatar({name,photoUrl,className}:{name:string;photoUrl?:string|null;className:string}){
 const [failed,setFailed]=useState(false); const src=photoUrl?resolveMediaUrl(photoUrl):'';
 if(src&&!failed) return <img src={src} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(true)} className={`${className} object-cover`} aria-hidden="true"/>;
 return <span className={className} aria-hidden="true">{studentInitials(name)}</span>;
}
