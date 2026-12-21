import React, { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import api from "../utils/api";
export default function PrivateApplication(){
 const {id}=useParams(); const [sp]=useSearchParams(); const token=sp.get("token")||"";
 const [app,setApp]=useState(null); const [err,setErr]=useState("");
 useEffect(()=>{ const m=document.createElement("meta"); m.name="robots"; m.content="noindex,nofollow"; document.head.appendChild(m);
  api.get(`/api/jobs/private/${id}`,{params:{token}}).then(r=>setApp(r.data.application)).catch(()=>setErr("Link non valido, scaduto o revocato."));
  return ()=>m.remove(); },[id,token]);
 if(err) return <main style={{minHeight:"100vh",background:"#000",padding:"7rem 1rem",color:"white"}}><p>{err}</p></main>;
 if(!app) return <main style={{minHeight:"100vh",background:"#000",padding:"7rem 1rem",color:"white"}}>Caricamento…</main>;
 const rows=[["Posizione",app.positionTitle],["Email",app.email],["Telefono",app.phone],["Città",app.city],["Competenze",app.skills],["Esperienza",app.experience],["Presentazione",app.coverLetter],["Portfolio",app.portfolioUrl],["Stato",app.status]];
 return <main style={{minHeight:"100vh",background:"#000",padding:"6.5rem 1rem 4rem",color:"white"}}><div style={{maxWidth:760,margin:"0 auto"}}>
 <h1>Candidatura privata: {app.name}</h1><p style={{color:"var(--text-muted)"}}>Link privato temporaneo, non condividere pubblicamente.</p>
 {rows.filter(([,v])=>v).map(([k,v])=><div key={k} style={{margin:"1rem 0"}}><b>{k}</b><p style={{color:"var(--text-muted)",whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{v}</p></div>)}
 {app.cvFileName && <a className="btn-primary" style={{display:"inline-flex",padding:"0.85rem 1.6rem",textDecoration:"none"}} href={`/api/jobs/private/${id}/cv?token=${encodeURIComponent(token)}`}>Scarica CV ({app.cvFileName})</a>}
 </div></main>;
}
