const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const ROOT=__dirname, PUBLIC=path.join(ROOT,'public'), DATA=path.join(ROOT,'data');
const ORDERS=path.join(DATA,'orders.json'), PORT=process.env.PORT||3000;
fs.mkdirSync(DATA,{recursive:true}); if(!fs.existsSync(ORDERS))fs.writeFileSync(ORDERS,'[]');
const pool=process.env.DATABASE_URL?new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_URL.includes('render.com')?{rejectUnauthorized:false}:undefined,max:5,connectionTimeoutMillis:10000}):null;
let dbReady=false, dbError=null;
const webSearchLimits=new Map();
const seed=[
['p1','आटा 5 किलो','राशन',210,'पैक','🌾'],['p2','चावल 5 किलो','राशन',290,'पैक','🍚'],['p3','खाने का तेल 1 लीटर','राशन',145,'बोतल','🫗'],['p4','दाल 1 किलो','राशन',135,'पैक','🫘'],['p5','नहाने का साबुन','पर्सनल केयर',35,'पीस','🧼'],['p6','शैम्पू','पर्सनल केयर',75,'पैक','🧴'],['p7','बिस्कुट','स्नैक्स',20,'पैक','🍪'],['p8','नमकीन','स्नैक्स',30,'पैक','🥨'],['p9','दूध 500 ml','डेयरी',32,'पाउच','🥛'],['p10','ठंडा पेय','पेय पदार्थ',40,'बोतल','🥤'],['p11','कॉपी','स्टेशनरी',45,'पीस','📒'],['p12','पेन','स्टेशनरी',10,'पीस','🖊️']
].map(([id,name,category,price,unit,emoji])=>({id,name,category,price,unit,emoji,active:true,sample:true,stock:50}));
async function initDatabase(){
 if(!pool)return;
 await pool.query(`
 CREATE TABLE IF NOT EXISTS store_products(id TEXT PRIMARY KEY,name VARCHAR(120) NOT NULL,category VARCHAR(60) NOT NULL,price NUMERIC(12,2) NOT NULL CHECK(price>=0),unit VARCHAR(30) NOT NULL DEFAULT 'पीस',emoji VARCHAR(12) NOT NULL DEFAULT '🛍️',stock INTEGER NOT NULL DEFAULT 0,active BOOLEAN NOT NULL DEFAULT TRUE,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS store_orders(id TEXT PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),customer_name VARCHAR(80) NOT NULL,phone VARCHAR(20) NOT NULL,address VARCHAR(400) NOT NULL,total NUMERIC(12,2) NOT NULL,status VARCHAR(30) NOT NULL DEFAULT 'received',payment_method VARCHAR(20) NOT NULL DEFAULT 'cod',payment_status VARCHAR(30) NOT NULL DEFAULT 'pay_on_delivery');
 ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'cod';
 ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30) NOT NULL DEFAULT 'pay_on_delivery';
 CREATE TABLE IF NOT EXISTS store_order_items(id BIGSERIAL PRIMARY KEY,order_id TEXT NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,product_id VARCHAR(40) NOT NULL,product_name VARCHAR(120) NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),unit_price NUMERIC(12,2) NOT NULL CHECK(unit_price>=0));
 CREATE INDEX IF NOT EXISTS store_orders_created_at_idx ON store_orders(created_at DESC);
 `);
 const count=await pool.query('SELECT COUNT(*)::int AS n FROM store_products');
 if(!count.rows[0].n)for(const p of seed)await pool.query('INSERT INTO store_products(id,name,category,price,unit,emoji,stock,active) VALUES($1,$2,$3,$4,$5,$6,$7,true)',[p.id,p.name,p.category,p.price,p.unit,p.emoji,p.stock]);
 dbReady=true;dbError=null;console.log('PostgreSQL tables ready');
}
function send(res,code,data,type='application/json; charset=utf-8',headers={}){res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store',...headers});res.end(type.startsWith('application/json')?JSON.stringify(data):data)}
function body(req){return new Promise((resolve,reject)=>{let s='';req.on('data',c=>{s+=c;if(s.length>100000)reject(Error('Request too large'))});req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch(e){reject(e)}})})}
function safeEqual(a,b){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y)}
function token(){const exp=Date.now()+8*60*60*1000,payload=Buffer.from(JSON.stringify({exp})).toString('base64url'),sig=crypto.createHmac('sha256',process.env.SESSION_SECRET).update(payload).digest('base64url');return payload+'.'+sig}
function isAdmin(req){if(!process.env.ADMIN_PASSWORD||!process.env.SESSION_SECRET)return false;const c=Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split('=').map(decodeURIComponent)));const t=c.store_admin||'',parts=t.split('.');if(parts.length!==2)return false;const sig=crypto.createHmac('sha256',process.env.SESSION_SECRET).update(parts[0]).digest('base64url');if(!safeEqual(sig,parts[1]))return false;try{return JSON.parse(Buffer.from(parts[0],'base64url').toString()).exp>Date.now()}catch{return false}}
async function admin(req,res){if(!isAdmin(req)){send(res,401,{error:'Admin login जरूरी है।'});return false}return true}
async function products(){if(pool&&dbReady){const r=await pool.query('SELECT id,name,category,price::float,unit,emoji,stock,active,false AS sample FROM store_products WHERE active=true ORDER BY name');return r.rows}return seed}
async function route(req,res){
 const u=new URL(req.url,'http://localhost'),p=u.pathname;
 if(req.method==='OPTIONS')return send(res,204,{});
 if(p==='/api/health')return send(res,200,{ok:true,service:'Rakesh General Store API',database:pool?(dbReady?'connected':'disconnected'):'not_configured',adminConfigured:!!(process.env.ADMIN_PASSWORD&&process.env.SESSION_SECRET)});
 if(p==='/api/web-search'&&req.method==='GET'){
  const query=String(u.searchParams.get('q')||'').trim().replace(/\\s+/g,' ').slice(0,120);
  if(query.length<2)return send(res,400,{error:'कम से कम 2 अक्षर का सामान नाम लिखें।'});
  if(!process.env.LANGSEARCH_API_KEY)return send(res,503,{error:'ऑनलाइन खोज चालू करने के लिए Render में LANGSEARCH_API_KEY सेट करें।'});
  const now=Date.now(),ip=req.socket.remoteAddress||'unknown',entry=webSearchLimits.get(ip)||{start:now,count:0};
  if(now-entry.start>60000){entry.start=now;entry.count=0;}
  if(entry.count>=10)return send(res,429,{error:'बहुत सारी खोज हो गईं। एक मिनट बाद फिर कोशिश करें।'});
  entry.count++;webSearchLimits.set(ip,entry);
  try{
   const upstream=await fetch('https://api.langsearch.com/v1/web-search',{method:'POST',headers:{Authorization:'Bearer '+process.env.LANGSEARCH_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({query:query+' buy online India',count:8}),signal:AbortSignal.timeout(15000)});
   if(!upstream.ok)throw Error('Search provider HTTP '+upstream.status);
   const payload=await upstream.json();
   if(String(payload.code)!=='200')throw Error(payload.message||'Search provider error');
   const pages=payload.data?.webPages?.value||[];
   const results=pages.map(x=>({title:String(x.name||'वेबसाइट').slice(0,180),url:String(x.url||''),snippet:String(x.snippet||'').slice(0,420)})).filter(x=>{try{return ['http:','https:'].includes(new URL(x.url).protocol)}catch{return false}});
   return send(res,200,{ok:true,query,results});
  }catch(e){console.error('Web search failed',e.message);return send(res,502,{error:'ऑनलाइन खोज अभी उपलब्ध नहीं है। थोड़ी देर बाद फिर कोशिश करें।'});}
 }
 if(p==='/api/products'&&req.method==='GET')return send(res,200,{products:await products(),priceNote:pool&&dbReady?'दुकान द्वारा अपडेट की गई कीमतें।':'डेमो कीमतें; DATABASE_URL जोड़ने पर स्थायी प्रोडक्ट मैनेजमेंट चालू होगा।'});
 if(p==='/api/admin/login'&&req.method==='POST'){const b=await body(req);if(!process.env.ADMIN_PASSWORD||!process.env.SESSION_SECRET)return send(res,503,{error:'ADMIN_PASSWORD और SESSION_SECRET सेट करना बाकी है।'});if(!safeEqual(b.password||'',process.env.ADMIN_PASSWORD))return send(res,401,{error:'पासवर्ड सही नहीं है।'});return send(res,200,{ok:true},'application/json; charset=utf-8',{'Set-Cookie':`store_admin=${token()}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=28800`});}
 if(p==='/api/admin/session'&&req.method==='GET')return send(res,200,{authenticated:isAdmin(req),configured:!!(process.env.ADMIN_PASSWORD&&process.env.SESSION_SECRET)});
 if(p==='/api/admin/logout'&&req.method==='POST')return send(res,200,{ok:true},'application/json; charset=utf-8',{'Set-Cookie':'store_admin=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'});
 if(p.startsWith('/api/admin/')){
  if(p==='/api/admin/login'&&req.method==='POST')return send(res,404,{error:'Not found'});
  if(!await admin(req,res))return;
  if(p==='/api/admin/products'&&req.method==='GET'){if(!pool||!dbReady)return send(res,503,{error:'PostgreSQL चालू करना बाकी है।'});const r=await pool.query('SELECT id,name,category,price::float,unit,emoji,stock,active FROM store_products ORDER BY name');return send(res,200,{products:r.rows})}
  if(p==='/api/admin/orders'&&req.method==='GET'){if(!pool||!dbReady)return send(res,503,{error:'PostgreSQL चालू करना बाकी है।'});const r=await pool.query('SELECT o.*,COALESCE(json_agg(json_build_object(\'name\',i.product_name,\'qty\',i.quantity,\'price\',i.unit_price)) FILTER(WHERE i.id IS NOT NULL),\'[]\') items FROM store_orders o LEFT JOIN store_order_items i ON i.order_id=o.id GROUP BY o.id ORDER BY o.created_at DESC LIMIT 200');return send(res,200,{orders:r.rows})}
  if(p==='/api/admin/products'&&req.method==='POST'){if(!pool||!dbReady)return send(res,503,{error:'PostgreSQL चालू करना बाकी है।'});const b=await body(req),id=String(b.id||'p'+crypto.randomUUID()).slice(0,40),name=String(b.name||'').trim(),category=String(b.category||'').trim(),price=Number(b.price),stock=Math.max(0,Math.floor(Number(b.stock)||0));if(!name||!category||!Number.isFinite(price)||price<0)return send(res,400,{error:'नाम, कैटेगरी और सही कीमत भरें।'});await pool.query('INSERT INTO store_products(id,name,category,price,unit,emoji,stock,active) VALUES($1,$2,$3,$4,$5,$6,$7,true) ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,category=EXCLUDED.category,price=EXCLUDED.price,unit=EXCLUDED.unit,emoji=EXCLUDED.emoji,stock=EXCLUDED.stock,active=true,updated_at=NOW()',[id,name,category,price,String(b.unit||'पीस').slice(0,30),String(b.emoji||'🛍️').slice(0,12),stock]);return send(res,200,{ok:true})}
  const statusMatch=p.match(/^\/api\/admin\/orders\/([^/]+)$/);if(statusMatch&&req.method==='PATCH'){if(!pool||!dbReady)return send(res,503,{error:'PostgreSQL चालू करना बाकी है।'});const b=await body(req),allowed=['received','confirmed','packed','out_for_delivery','delivered','cancelled'];if(!allowed.includes(b.status))return send(res,400,{error:'गलत स्टेटस'});await pool.query('UPDATE store_orders SET status=$1 WHERE id=$2',[b.status,statusMatch[1]]);return send(res,200,{ok:true})}
  return send(res,404,{error:'Admin endpoint नहीं मिला।'});
 }
 if(p.startsWith('/api/orders/')&&req.method==='GET'){
  const orderId=decodeURIComponent(p.slice('/api/orders/'.length)).trim();if(!orderId||orderId.length>40)return send(res,400,{error:'सही ऑर्डर ID डालें।'});
  const labels={received:'ऑर्डर मिला',confirmed:'ऑर्डर कन्फर्म',packed:'पैक हो गया',out_for_delivery:'डिलीवरी के लिए निकला',delivered:'डिलीवर हो गया',cancelled:'ऑर्डर रद्द'};
  if(pool&&dbReady){const r=await pool.query('SELECT o.id,o.total,o.status,COALESCE(json_agg(json_build_object(\'name\',i.product_name,\'qty\',i.quantity)) FILTER(WHERE i.id IS NOT NULL),\'[]\') items FROM store_orders o LEFT JOIN store_order_items i ON i.order_id=o.id WHERE o.id=$1 GROUP BY o.id',[orderId]);if(!r.rowCount)return send(res,404,{error:'इस ID का ऑर्डर नहीं मिला।'});const o=r.rows[0];return send(res,200,{orderId:o.id,total:Number(o.total),statusLabel:labels[o.status]||o.status,items:o.items});}
  const all=JSON.parse(fs.readFileSync(ORDERS,'utf8')),o=all.find(x=>x.id===orderId);if(!o)return send(res,404,{error:'इस ID का ऑर्डर नहीं मिला।'});return send(res,200,{orderId:o.id,total:o.total,statusLabel:labels[o.status]||o.status,items:o.items.map(i=>({name:i.name,qty:i.qty}))});
 }
 if(p==='/api/orders'&&req.method==='POST'){
  let client;try{const b=await body(req),name=String(b.name||'').trim(),phone=String(b.phone||'').trim(),address=String(b.address||'').trim(),paymentMethod=String(b.paymentMethod||'cod');if(!['cod','upi'].includes(paymentMethod))return send(res,400,{error:'भुगतान का सही विकल्प चुनें।'});if(paymentMethod==='upi'&&!process.env.STORE_UPI_ID)return send(res,503,{error:'UPI चालू करने के लिए Render में STORE_UPI_ID सेट करना बाकी है। अभी Cash on Delivery चुनें।'});if(!name||!phone||!address||!Array.isArray(b.items)||!b.items.length)return send(res,400,{error:'नाम, फोन, पता और सामान भरें।'});if(name.length>80||phone.length>20||address.length>400||b.items.length>50)return send(res,400,{error:'दी गई जानकारी बहुत लंबी है।'});
  let clean,total=0;if(pool&&dbReady){client=await pool.connect();await client.query('BEGIN');clean=[];for(const item of b.items){const r=await client.query('SELECT id,name,price::float,stock FROM store_products WHERE id=$1 AND active=true FOR UPDATE',[String(item.id||'')]);if(!r.rowCount)throw Error('कुछ सामान उपलब्ध नहीं है।');const pr=r.rows[0],qty=Math.max(1,Math.min(99,Math.floor(Number(item.qty)||1)));if(pr.stock<qty)throw Error(pr.name+' का स्टॉक पर्याप्त नहीं है।');clean.push({id:pr.id,name:pr.name,qty,price:pr.price});total+=pr.price*qty;}const oid='RK'+Date.now().toString().slice(-8);await client.query('INSERT INTO store_orders(id,customer_name,phone,address,total,status,payment_method,payment_status) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[oid,name,phone,address,total,'received',paymentMethod,paymentMethod==='upi'?'pending':'pay_on_delivery']);for(const i of clean){await client.query('INSERT INTO store_order_items(order_id,product_id,product_name,quantity,unit_price) VALUES($1,$2,$3,$4,$5)',[oid,i.id,i.name,i.qty,i.price]);await client.query('UPDATE store_products SET stock=stock-$1 WHERE id=$2',[i.qty,i.id])}await client.query('COMMIT');const upiLink=paymentMethod==='upi'?'upi://pay?'+new URLSearchParams({pa:process.env.STORE_UPI_ID,pn:process.env.STORE_UPI_NAME||'Rakesh Kumar Nishad General Store',am:total.toFixed(2),cu:'INR',tn:'Order '+oid}).toString():null;return send(res,201,{ok:true,orderId:oid,paymentMethod,paymentStatus:paymentMethod==='upi'?'pending':'pay_on_delivery',upiLink,message:paymentMethod==='upi'?'ऑर्डर दर्ज हुआ। UPI ऐप में भुगतान करें; दुकान भुगतान की पुष्टि करेगी।':'ऑर्डर अनुरोध दर्ज हो गया। भुगतान सामान मिलने पर करें।'});}
  clean=b.items.map(i=>({id:String(i.id||'').slice(0,40),name:String(i.name||'').slice(0,100),qty:Math.max(1,Math.min(99,Number(i.qty)||1)),price:Math.max(0,Number(i.price)||0)}));total=clean.reduce((s,i)=>s+i.price*i.qty,0);const oid='RK'+Date.now().toString().slice(-8),all=JSON.parse(fs.readFileSync(ORDERS,'utf8'));all.push({id:oid,createdAt:new Date().toISOString(),name,phone,address,items:clean,total,status:'received',paymentMethod,paymentStatus:paymentMethod==='upi'?'pending':'pay_on_delivery'});fs.writeFileSync(ORDERS,JSON.stringify(all,null,2));const upiLink=paymentMethod==='upi'?'upi://pay?'+new URLSearchParams({pa:process.env.STORE_UPI_ID,pn:process.env.STORE_UPI_NAME||'Rakesh Kumar Nishad General Store',am:total.toFixed(2),cu:'INR',tn:'Order '+oid}).toString():null;return send(res,201,{ok:true,orderId:oid,paymentMethod,paymentStatus:paymentMethod==='upi'?'pending':'pay_on_delivery',upiLink,message:paymentMethod==='upi'?'ऑर्डर दर्ज हुआ। UPI ऐप में भुगतान करें; दुकान भुगतान की पुष्टि करेगी।':'ऑर्डर अनुरोध दर्ज हुआ। अभी डेटाबेस कनेक्ट नहीं है। भुगतान सामान मिलने पर करें।'});}
  catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});console.error('Order save failed',e.message);return send(res,400,{error:e.message||'ऑर्डर दर्ज नहीं हो सका।'});}finally{if(client)client.release()}
 }
 let file=path.normalize(path.join(PUBLIC,p==='/'?'/index.html':decodeURIComponent(p)));if(!file.startsWith(PUBLIC+path.sep))return send(res,403,'Forbidden','text/plain');fs.readFile(file,(e,b)=>{if(e)return send(res,404,'Not found','text/plain');const ext=path.extname(file),types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.txt':'text/plain; charset=utf-8','.xml':'application/xml; charset=utf-8'};send(res,200,b,types[ext]||'application/octet-stream',{'Cache-Control':ext==='.html'?'public, max-age=300, stale-while-revalidate=3600':'public, max-age=3600','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','X-Frame-Options':'SAMEORIGIN'})});
}
http.createServer((req,res)=>route(req,res).catch(e=>{console.error(e);send(res,500,{error:'सर्वर में समस्या हुई।'})})).listen(PORT,'0.0.0.0',()=>console.log('Store listening '+PORT));
if(pool)initDatabase().catch(e=>{dbError=e.message;console.error('PostgreSQL initialization failed',dbError)});
process.on('SIGTERM',async()=>{if(pool)await pool.end();process.exit(0)});
