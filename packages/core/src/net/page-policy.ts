import { createHash } from "node:crypto";
import { videoPlayers } from "@contentflurry/schema/video";
import { viewAfterSeconds } from "../data/views.ts";

/**
 * One of five scripts a public page can run. It gives each interactive part the height it asks for. Parts
 * run in frames of their own, cut off from the site (D-127), so they can't do it themselves.
 */
export const pageScript =
  'addEventListener("message",e=>{let h=e.data&&e.data.cfHeight;if(typeof h=="number"&&h>=0)for(let f of document.querySelectorAll("iframe.cf-interactive"))if(f.contentWindow==e.source)f.height=Math.min(Math.ceil(h),5000)})';

/**
 * Another: when a visitor presses something in a plugin's piece that answers, only that piece
 * is drawn again, not the page (D-167). Without scripts the same form opens the answer as a page.
 *
 * The page is the same for everyone, so a browser remembers which pieces it answered and asks for its
 * own version of those. A piece's address is its `data-answers`.
 */
export const answerScript = `(()=>{
const kept="cf-answered",pieces="[data-answers^='/_p/']";
const list=()=>{try{const all=JSON.parse(localStorage.getItem(kept)||"[]");return Array.isArray(all)?all:[]}catch{return[]}};
const remember=(piece)=>{try{localStorage.setItem(kept,JSON.stringify([piece,...list().filter((x)=>x!==piece)].slice(0,500)))}catch{}};
const ask=async(address,body)=>{const r=await fetch(address,{method:body?"POST":"GET",headers:{Accept:"application/json"},...(body?{body}:{})});return r.json()};
addEventListener("submit",async(e)=>{
  // Not form.action: a field called "action" would take its place.
  const form=e.target,to=form.getAttribute("action")||"",box=form.closest(pieces),pressed=e.submitter;
  if(!box||e.defaultPrevented||!to.startsWith("/_p/"))return;
  e.preventDefault();
  if(box.ariaBusy==="true")return;
  box.ariaBusy="true";
  const body=new URLSearchParams(new FormData(form,pressed));
  let a;
  try{a=await ask(to,body)}catch{a={}}
  box.ariaBusy="false";
  if(a.go){location.href=a.go;return}
  if(typeof a.html!=="string"){
    let says=box.querySelector("[role=alert]");
    if(!says){says=document.createElement("p");says.setAttribute("role","alert");box.append(says)}
    says.textContent=a.problem||box.dataset.problem;
    return;
  }
  const within=box.contains(document.activeElement);
  box.innerHTML=a.html;
  if(a.mine)remember(box.dataset.answers);
  if(within){
    const same=pressed&&pressed.id&&document.getElementById(pressed.id);
    if(!same)box.tabIndex=-1;
    (same||box).focus({preventScroll:true});
  }
});
addEventListener("DOMContentLoaded",()=>{
  const mine=list();
  for(const box of document.querySelectorAll(pieces))
    if(mine.includes(box.dataset.answers))ask(box.dataset.answers).then((a)=>{if(a.html&&!box.contains(document.activeElement))box.innerHTML=a.html},()=>{});
});
})()`;

/**
 * The third: "Show more" under a list puts the next items in the page, not the visitor in another
 * one (D-175). The link is the same page with a longer list, and what's new in it is taken over.
 */
export const moreScript = `addEventListener("click",async(e)=>{
  const link=e.target.closest?.("a[data-more]"),name=link?.dataset.more,list=name&&document.getElementById(name);
  if(!list||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  e.preventDefault();
  if(link.ariaBusy==="true")return;
  link.ariaBusy="true";
  try{
    const r=await fetch(link.href);
    const page=new DOMParser().parseFromString(await r.text(),"text/html");
    const items=[...page.getElementById(name).children].slice(list.children.length);
    if(!r.ok||!items.length)throw 0;
    list.append(...items);
    const next=page.querySelector('a[data-more="'+name+'"]');
    if(next)link.replaceWith(next);else link.remove();
    items[0].tabIndex=-1;
    items[0].focus({preventScroll:true});
  }catch{location.href=link.href}
})`;

/**
 * The fourth: a video's player loads only when someone presses play (D-201), so nobody's browser asks
 * YouTube or Vimeo for anything before they chose to watch. The link is the video's own page, which
 * opens without scripts; `data-play` is the player, and only one of the players is taken.
 */
export const playScript = `addEventListener("click",(e)=>{
  const link=e.target.closest?.("a[data-play]"),to=link?.dataset.play||"";
  if(!link||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  if(!${JSON.stringify(videoPlayers.split(" "))}.some((at)=>to.startsWith(at+"/")))return;
  e.preventDefault();
  const frame=document.createElement("iframe");
  frame.src=to;
  frame.title=link.dataset.title||link.textContent.trim();
  frame.allow="autoplay; encrypted-media; fullscreen; picture-in-picture";
  frame.allowFullscreen=true;
  frame.referrerPolicy="strict-origin-when-cross-origin";
  link.replaceWith(frame);
  frame.focus();
})`;

/**
 * And the last, only while the owner counts readers (D-176): for how long someone was really there and how
 * far they got down the text, told to the site itself when they leave. It stores nothing on their device,
 * and does nothing in a browser that asks not to be followed.
 */
export const countScript = `(()=>{
const asks=navigator;
if(asks.globalPrivacyControl||asks.doNotTrack==="1")return;
const id=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(15)))).replace(/[+]/g,"-").replace(/[/]/g,"_");
let seconds=0,depth=0,last=Date.now(),told="",text;
const tell=()=>{
  if(seconds<${viewAfterSeconds})return;
  const says=JSON.stringify({id,path:location.pathname,seconds,depth,referrer:document.referrer,search:location.search,touch:asks.maxTouchPoints>1,robot:!!asks.webdriver});
  if(says!==told&&asks.sendBeacon("/_read",says))told=says;
};
for(const e of ["scroll","pointermove","pointerdown","keydown","touchmove"])addEventListener(e,()=>{last=Date.now()},{passive:true});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")tell();else last=Date.now()});
setInterval(()=>{
  if(document.visibilityState==="hidden"||Date.now()-last>45e3)return;
  // The longest text on the page, and not the comments or other articles under it.
  text??=[...document.querySelectorAll(".rich-text")].sort((a,b)=>b.offsetHeight-a.offsetHeight)[0]||document.querySelector("main")||document.body;
  const box=text.getBoundingClientRect();
  depth=Math.max(depth,Math.min(100,Math.round(100*(innerHeight-box.top)/(box.height||1))));
  if(++seconds===${viewAfterSeconds})tell();
},1e3);
})()`;

/** How a page's policy names a script, so that one runs and no other. */
export const scriptHash = (script: string): string =>
  `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

/**
 * What a page made by a theme may load and do. No third-party requests by default (invariant 10). No
 * scripts but ours: a stranger's theme could otherwise act as whoever is signed in, with the admin at
 * the same address. No frames but video players: an interactive part could otherwise send its own frame
 * to another website, along with what the visitor typed.
 */
export const pagePolicy = (forms: "'self'" | "'none'"): string =>
  `default-src 'self'; script-src ${scriptHash(pageScript)} ${scriptHash(answerScript)} ${scriptHash(moreScript)} ${scriptHash(playScript)} ${scriptHash(countScript)}; img-src 'self' https: data:; media-src 'self' https:; frame-src 'self' ${videoPlayers}; object-src 'none'; base-uri 'self'; form-action ${forms}`;
