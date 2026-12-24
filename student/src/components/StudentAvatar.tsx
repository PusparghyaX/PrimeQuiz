import { useState } from 'react';
import { leaderboardInitials } from '../utils/examLogic';
export function StudentAvatar({name,photoUrl,className}:{name:string;photoUrl?:string|null;className:string}){
 const [failed,setFailed]=useState(false);
 if(photoUrl&&!failed) return <img src={photoUrl} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(true)} className={`${className} object-cover`} aria-hidden="true"/>;
 return <span className={className} aria-hidden="true">{leaderboardInitials(name)}</span>;
}
