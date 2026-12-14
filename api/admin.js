import crypto from "crypto";
const COOKIE="pacoca_admin", BUCKET="player-avatars", SESSION=8*60*60;
const json=(res,status,data)=>res.status(status).json(data);
function equal(a,b){const x=Buffer.from(String(a||"")),y=Buffer.from(String(b||""));return x.length===y.length&&crypto.timingSafeEqual(x,y);}
function sign(v,s){return crypto.createHmac("sha256",s).update(v).digest("base64url");}
function cookie(req){const v=(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"="));return v?decodeURIComponent(v.slice(COOKIE.length+1)):"";}
function session(s){const p=Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+SESSION})).toString("base64url");return p+"."+sign(p,s);}
function auth(req,s){const t=cookie(req),[p,h]=t.split(".");if(!p||!h||!equal(h,sign(p,s)))return false;try{return JSON.parse(Buffer.from(p,"base64url").toString()).exp>Date.now()/1000;}catch{return false;}}
function setCookie(res,v,age){res.setHeader("Set-Cookie",`${COOKIE}=${encodeURIComponent(v)}; HttpOnly; Secure; SameSite=Strict; Path=/api; Max-Age=${age}`);}
async function body(req){if(req.body&&typeof req.body==="object")return req.body;let s="";for await(const c of req)s+=c;try{return JSON.parse(s||"{}");}catch{return {};}}
function cfg(){const c={url:process.env.SUPABASE_URL?.replace(/\/$/,""),key:process.env.SUPABASE_SERVICE_ROLE_KEY,riot:process.env.RIOT_API_KEY,password:process.env.ADMIN_PASSWORD,secret:process.env.ADMIN_SESSION_SECRET,cron:process.env.CRON_SECRET};if(!c.url||!c.key||!c.riot||!c.password||!c.secret||c.secret.length<32)throw Error("Verifique as variáveis do Supabase, Riot e administrador na Vercel.");return c;}
async function sb(c,path,opt={}){const r=await fetch(`${c.url}/rest/v1/${path}`,{...opt,headers:{apikey:c.key,Authorization:`Bearer ${c.key}`,"Content-Type":"application/json",...(opt.headers||{})}});const t=await r.text();if(!r.ok)throw Error(`Supabase (${r.status}): ${t}`);return t?JSON.parse(t):[];}
async function store(c,path,opt={}){const r=await fetch(`${c.url}/storage/v1/${path}`,{...opt,headers:{apikey:c.key,Authorization:`Bearer ${c.key}`,...(opt.headers||{})}});const t=await r.text();if(!r.ok)throw Error(`Supabase Storage (${r.status}): ${t}`);return t?JSON.parse(t):{};}
async function riot(url,key){const r=await fetch(url,{headers:{"X-Riot-Token":key},cache:"no-store"}),t=await r.text();if(!r.ok){let m=t;try{m=JSON.parse(t).status?.message||t;}catch{}throw Error(`Riot API (${r.status}): ${m}`);}return t?JSON.parse(t):null;}
function oldPath(url){const marker=`/storage/v1/object/public/${BUCKET}/`,i=(url||"").indexOf(marker);return i<0?null:decodeURIComponent(url.slice(i+marker.length).split("?")[0]);}
export default async function handler(req,res){
 let c;try{c=cfg();}catch(e){return json(res,500,{error:e.message});}
 if(req.method==="POST"){
  const b=await body(req);
  if(b.action==="login"){if(!equal(b.password,c.password))return json(res,401,{error:"Senha incorreta."});setCookie(res,session(c.secret),SESSION);return json(res,200,{success:true});}
  if(b.action==="logout"){setCookie(res,"",0);return json(res,200,{success:true});}
  if(!auth(req,c.secret))return json(res,401,{error:"Acesso não autorizado. Entre novamente."});
  if(b.action==="sync"){
   if(!c.cron)return json(res,500,{error:"CRON_SECRET não está configurado na Vercel."});
   try{
    const host=req.headers.host||process.env.VERCEL_URL;
    if(!host)return json(res,500,{error:"Não foi possível identificar o endereço do site."});
    const origin=host.startsWith("http://")||host.startsWith("https://")?host:`https://${host}`;
    const response=await fetch(`${origin.replace(/\/$/,"")}/api/sync`,{headers:{Authorization:`Bearer ${c.cron}`},cache:"no-store"});
    const result=await response.json().catch(()=>({error:"Resposta inválida da sincronização."}));
    return json(res,response.status,result);
   }catch(e){return json(res,500,{error:`Falha ao iniciar sincronização: ${e.message}`});}
  }
  if(b.action==="add"){
   const gameName=String(b.gameName||"").trim(),tagLine=String(b.tagLine||"").trim().replace(/^#/,"");
   if(!gameName||!tagLine)return json(res,400,{error:"Informe o Riot ID e a tag."});
   try{
    const list=await sb(c,"players?select=id,game_name,tag_line,account_type&order=created_at.asc");
    const accountType=String(b.accountType||"smurf").toLowerCase();
    if(!["main","smurf"].includes(accountType))return json(res,400,{error:"Tipo de conta inválido."});
    const smurfCount=list.filter(x=>(x.account_type||"smurf")==="smurf").length;
    if(accountType==="smurf"&&smurfCount>=4)return json(res,409,{error:"As quatro vagas de contas Smurf do SoloBoom já estão preenchidas."});
    if(list.some(p=>p.game_name.toLowerCase()===gameName.toLowerCase()&&p.tag_line.toLowerCase()===tagLine.toLowerCase()))return json(res,409,{error:"Essa conta já está cadastrada."});
    const a=await riot(`https://americas.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,c.riot);
    const entries=await riot(`https://br1.api.riotgames.com/lol/league/v4/entries/by-puuid/${encodeURIComponent(a.puuid)}`,c.riot);
    const solo=(entries||[]).find(x=>x.queueType==="RANKED_SOLO_5x5");
    const p={game_name:a.gameName||gameName,tag_line:a.tagLine||tagLine,puuid:a.puuid,account_type:accountType,tier:solo?.tier||"UNRANKED",division:solo?.rank||null,lp:solo?.leaguePoints||0,wins:solo?.wins||0,losses:solo?.losses||0,updated_at:new Date().toISOString()};
    const out=await sb(c,"players?on_conflict=game_name,tag_line&select=id,game_name,tag_line,tier,division,lp,wins,losses,avatar_url,lane",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify(p)});
    return json(res,200,{success:true,player:out[0]||p});
   }catch(e){return json(res,400,{error:e.message});}
  }
  if(b.action==="set_account_type"){
   const id=String(b.playerId||""),accountType=String(b.accountType||"").toLowerCase();
   if(!/^[0-9a-f-]{36}$/i.test(id))return json(res,400,{error:"Participante inválido."});
   if(!["main","smurf"].includes(accountType))return json(res,400,{error:"Tipo de conta inválido."});
   try{await sb(c,`players?id=eq.${encodeURIComponent(id)}`,{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({account_type:accountType})});return json(res,200,{success:true});}catch(e){return json(res,500,{error:e.message});}
  }
  if(b.action==="set_goal"){
   const id=String(b.playerId||""),goal=String(b.goal||"");
   if(!/^[0-9a-f-]{36}$/i.test(id))return json(res,400,{error:"Participante inválido."});
   let target={target_tier:null,target_division:null};
   if(goal){
    const [tier,division]=goal.split(":");
    const tiers=["IRON","BRONZE","SILVER","GOLD","PLATINUM","EMERALD","DIAMOND","MASTER","GRANDMASTER","CHALLENGER"];
    if(!tiers.includes(tier)||!["IV","III","II","I",""].includes(division)||((tiers.indexOf(tier)<=6)&&!division)||((tiers.indexOf(tier)>6)&&division))return json(res,400,{error:"Meta de elo inválida."});
    target={target_tier:tier,target_division:division||null};
   }
   try{await sb(c,`players?id=eq.${encodeURIComponent(id)}`,{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify(target)});return json(res,200,{success:true});}catch(e){return json(res,500,{error:e.message});}
  }
  if(b.action==="set_lane"){
   const id=String(b.playerId||""),lane=String(b.lane||"").toUpperCase();
   const allowed=["TOP","JUNGLE","MID","ADC","SUPPORT"];
   if(!/^[0-9a-f-]{36}$/i.test(id))return json(res,400,{error:"Participante inválido."});
   if(lane!==""&&!allowed.includes(lane))return json(res,400,{error:"Função inválida."});
   try{await sb(c,`players?id=eq.${encodeURIComponent(id)}`,{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({lane:lane||null})});return json(res,200,{success:true});}catch(e){return json(res,500,{error:e.message});}
  }
  if(b.action==="avatar"){
   const id=String(b.playerId||""),m=String(b.dataUrl||"").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
   if(!/^[0-9a-f-]{36}$/i.test(id))return json(res,400,{error:"Participante inválido."});
   if(!m)return json(res,400,{error:"Envie uma imagem JPG, PNG ou WebP."});
   const buf=Buffer.from(m[2],"base64");if(!buf.length||buf.length>2*1024*1024)return json(res,413,{error:"A imagem precisa ter no máximo 2 MB."});
   try{
    const exists=await sb(c,`players?select=id&id=eq.${encodeURIComponent(id)}`);if(!exists.length)return json(res,404,{error:"Participante não encontrado."});
    await store(c,`object/${BUCKET}/${id}`,{method:"POST",headers:{"Content-Type":m[1],"x-upsert":"true"},body:buf});
    const url=`${c.url}/storage/v1/object/public/${BUCKET}/${id}?v=${Date.now()}`;
    await sb(c,`players?id=eq.${encodeURIComponent(id)}`,{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({avatar_url:url})});
    return json(res,200,{success:true,avatar_url:url});
   }catch(e){return json(res,500,{error:e.message});}
  }
  if(b.action==="remove_avatar"){
   const id=String(b.playerId||"");if(!/^[0-9a-f-]{36}$/i.test(id))return json(res,400,{error:"Participante inválido."});
   try{const rows=await sb(c,`players?select=avatar_url&id=eq.${encodeURIComponent(id)}`);if(!rows.length)return json(res,404,{error:"Participante não encontrado."});const p=oldPath(rows[0].avatar_url);if(p)await store(c,`object/${BUCKET}`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({prefixes:[p]})});await sb(c,`players?id=eq.${encodeURIComponent(id)}`,{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({avatar_url:null})});return json(res,200,{success:true});}catch(e){return json(res,500,{error:e.message});}
  }
  return json(res,400,{error:"Ação inválida."});
 }
 if(req.method==="GET"){
  if(!auth(req,c.secret))return json(res,401,{error:"Acesso não autorizado."});
  try{return json(res,200,{players:await sb(c,"players?select=id,game_name,tag_line,tier,division,lp,wins,losses,updated_at,avatar_url,lane,account_type,target_tier,target_division&order=created_at.asc")});}catch(e){return json(res,500,{error:e.message});}
 }
 if(req.method==="DELETE"){
  if(!auth(req,c.secret))return json(res,401,{error:"Acesso não autorizado."});
  const b=await body(req),id=String(b.playerId||"");if(!/^[0-9a-f-]{36}$/i.test(id))return json(res,400,{error:"Participante inválido."});
  try{const rows=await sb(c,`players?select=avatar_url&id=eq.${encodeURIComponent(id)}`),p=rows.length?oldPath(rows[0].avatar_url):null;if(p)await store(c,`object/${BUCKET}`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({prefixes:[p]})});await sb(c,`player_champions?player_id=eq.${encodeURIComponent(id)}`,{method:"DELETE"});await sb(c,`rank_history?player_id=eq.${encodeURIComponent(id)}`,{method:"DELETE"});await sb(c,`players?id=eq.${encodeURIComponent(id)}`,{method:"DELETE"});return json(res,200,{success:true});}catch(e){return json(res,500,{error:e.message});}
 }
 res.setHeader("Allow","GET,POST,DELETE");return json(res,405,{error:"Método não permitido."});
}