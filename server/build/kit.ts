// The one-shot kit: window.db, injected into one-shot pages at deploy time. Apps are written against this,
// never against a host, so the provider behind it can change (built-in now; Vercel/Supabase later, #52).

export const ONESHOT_RULES = "This is a ONE-SHOT app with a real backend. `window.db` already exists (never define or mock it): " +
  "`await db.list(c)` → items ({id, createdAt, ...fields}); `await db.add(c, fields)` → item; `await db.update(c, id, patch)`; " +
  "`await db.remove(c, id)`; `db.watch(c, items => render(items))` calls back now and on every change (by anyone). " +
  "Collection names: lowercase letters, numbers, - or _. Save everything users create or change with db so it persists and " +
  "is shared live; render lists with db.watch. On first load, if a main collection is empty, add 3-5 realistic sample items. " +
  "Handle errors with a small inline message. Do not use localStorage for app data. " +
  "If the app needs an outside API that takes a key, call `await secrets.fetch(\"KEY_NAME\", \"https://api.site.com/...\", {method, headers, body})` " +
  "(`window.secrets` already exists too; returns {ok, status, json(), text()}): the server adds the room's key, so never put a key in the page or ask for one.";

export function kitScript(base: string): string {
  return `<script>(()=>{const B=${JSON.stringify(base)}+"db/";
const q=async(m,p,b)=>{const r=await fetch(B+p,{method:m,headers:{"content-type":"application/json"},body:b===undefined?undefined:JSON.stringify(b)});
if(!r.ok)throw new Error((await r.json().catch(()=>({}))).error||("save failed ("+r.status+")"));return r.status===204?undefined:r.json();};
const e=encodeURIComponent;
window.secrets={async fetch(n,u,i={}){const b=i.body==null||typeof i.body==="string"?i.body:JSON.stringify(i.body);
const r=await fetch(${JSON.stringify(base)}+"secret/"+e(n),{method:"POST",headers:{"content-type":"application/json"},
body:JSON.stringify({url:String(u),method:i.method,headers:Object.fromEntries(new Headers(i.headers||{})),body:b})});
const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||("call failed ("+r.status+")"));
return{ok:d.status>=200&&d.status<300,status:d.status,headers:d.headers,text:async()=>d.body,json:async()=>JSON.parse(d.body)};}};
window.db={list:async c=>(await q("GET",e(c))).items,add:(c,f)=>q("POST",e(c),f||{}),update:(c,i,p)=>q("PATCH",e(c)+"/"+e(i),p||{}),
remove:(c,i)=>q("DELETE",e(c)+"/"+e(i)),watch(c,fn){let last="",stop=false;const tick=async()=>{if(stop)return;try{const it=await window.db.list(c);
const s=JSON.stringify(it);if(s!==last){last=s;fn(it);}}catch(_){}if(!stop)setTimeout(tick,2000);};tick();return()=>{stop=true;};}};})();</script>`;
}

/** For the live preview: the same window.db API, kept in memory, so a half-written page never writes real data. */
export const MEMORY_KIT = `<script>(()=>{const D={},w=[],e=c=>(D[c]=D[c]||[]),n=()=>w.forEach(([c,f])=>f(e(c).slice()));let k=0;
window.db={list:async c=>e(c).slice(),add:async(c,f)=>{const it={...f,id:"p"+(++k),createdAt:Date.now()};e(c).push(it);n();return it;},
update:async(c,i,p)=>{const it=e(c).find(x=>x.id===i);if(it)Object.assign(it,p);n();return it;},
remove:async(c,i)=>{D[c]=e(c).filter(x=>x.id!==i);n();},watch(c,f){w.push([c,f]);f(e(c).slice());return()=>{};}};
window.secrets={fetch:async()=>{throw new Error("secrets work once the app is live");}};})();</script>`;

/** Puts the kit first in <head> (or at the top) so the app's own scripts can use window.db. */
export function injectKit(html: string, base: string, kit = kitScript(base)): string {
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + kit + html.slice(head.index + head[0].length);
  const top = /<html[^>]*>/i.exec(html);
  return top ? html.slice(0, top.index + top[0].length) + kit + html.slice(top.index + top[0].length) : kit + html;
}
