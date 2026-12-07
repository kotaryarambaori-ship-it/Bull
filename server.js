const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const ORDERS = path.join(DATA, 'orders.json');
const PORT = process.env.PORT || 3000;
fs.mkdirSync(DATA, { recursive: true });
if (!fs.existsSync(ORDERS)) fs.writeFileSync(ORDERS, '[]');

const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('render.com') ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
}) : null;
let dbReady = false;
let dbError = null;

const products = [
  {id:'p1',name:'आटा 5 किलो',category:'राशन',price:210,unit:'पैक',emoji:'🌾',sample:true},
  {id:'p2',name:'चावल 5 किलो',category:'राशन',price:290,unit:'पैक',emoji:'🍚',sample:true},
  {id:'p3',name:'खाने का तेल 1 लीटर',category:'राशन',price:145,unit:'बोतल',emoji:'🫗',sample:true},
  {id:'p4',name:'दाल 1 किलो',category:'राशन',price:135,unit:'पैक',emoji:'🫘',sample:true},
  {id:'p5',name:'नहाने का साबुन',category:'पर्सनल केयर',price:35,unit:'पीस',emoji:'🧼',sample:true},
  {id:'p6',name:'शैम्पू',category:'पर्सनल केयर',price:75,unit:'पैक',emoji:'🧴',sample:true},
  {id:'p7',name:'बिस्कुट',category:'स्नैक्स',price:20,unit:'पैक',emoji:'🍪',sample:true},
  {id:'p8',name:'नमकीन',category:'स्नैक्स',price:30,unit:'पैक',emoji:'🥨',sample:true},
  {id:'p9',name:'दूध 500 ml',category:'डेयरी',price:32,unit:'पाउच',emoji:'🥛',sample:true},
  {id:'p10',name:'ठंडा पेय',category:'पेय पदार्थ',price:40,unit:'बोतल',emoji:'🥤',sample:true},
  {id:'p11',name:'कॉपी',category:'स्टेशनरी',price:45,unit:'पीस',emoji:'📒',sample:true},
  {id:'p12',name:'पेन',category:'स्टेशनरी',price:10,unit:'पीस',emoji:'🖊️',sample:true}
];

async function initDatabase() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS store_orders (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      customer_name VARCHAR(80) NOT NULL,
      phone VARCHAR(20) NOT NULL,
      address VARCHAR(400) NOT NULL,
      total NUMERIC(12,2) NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'received'
    );
    CREATE TABLE IF NOT EXISTS store_order_items (
      id BIGSERIAL PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
      product_id VARCHAR(40) NOT NULL,
      product_name VARCHAR(100) NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0)
    );
    CREATE INDEX IF NOT EXISTS store_orders_created_at_idx ON store_orders(created_at DESC);
  `);
  dbReady = true;
  dbError = null;
  console.log('PostgreSQL connected; store order tables ready');
}
function send(res, code, data, type='application/json; charset=utf-8') {
  res.writeHead(code, {'Content-Type':type,'Cache-Control':'no-store'});
  res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
}
function readBody(req) {
  return new Promise((resolve,reject)=>{
    let body=''; req.on('data',c=>{body+=c;if(body.length>100000) reject(new Error('Request too large'));});
    req.on('end',()=>{try{resolve(JSON.parse(body||'{}'));}catch(e){reject(e);}});
  });
}
const server = http.createServer(async (req,res)=>{
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (url.pathname === '/api/health') return send(res,200,{ok:true,service:'Rakesh General Store API',database:pool?(dbReady?'connected':'disconnected'):'not_configured'});
  if (url.pathname === '/api/products' && req.method === 'GET') return send(res,200,{products,priceNote:'दिखाई गई कीमतें केवल नमूना हैं; दुकान से पुष्टि करें।'});
  if (url.pathname === '/api/orders' && req.method === 'POST') {
    let client;
    try {
      const body = await readBody(req);
      const name = String(body.name||'').trim(), phone=String(body.phone||'').trim(), address=String(body.address||'').trim();
      if (!name || !phone || !address || !Array.isArray(body.items) || !body.items.length) return send(res,400,{error:'नाम, फोन, पता और सामान भरें।'});
      if (name.length>80 || phone.length>20 || address.length>400 || body.items.length>50) return send(res,400,{error:'दी गई जानकारी बहुत लंबी है।'});
      const cleanItems = body.items.map(i=>({id:String(i.id||'').slice(0,40),name:String(i.name||'').slice(0,100),qty:Math.max(1,Math.min(99,Number(i.qty)||1)),price:Math.max(0,Number(i.price)||0)}));
      const total = cleanItems.reduce((s,i)=>s+i.price*i.qty,0);
      const orderId='RK'+Date.now().toString().slice(-8);
      if (pool) {
        if (!dbReady) return send(res,503,{error:'Database अभी तैयार नहीं है। कुछ देर बाद कोशिश करें।'});
        client=await pool.connect();
        await client.query('BEGIN');
        await client.query('INSERT INTO store_orders(id,customer_name,phone,address,total,status) VALUES($1,$2,$3,$4,$5,$6)',[orderId,name,phone,address,total,'received']);
        for (const item of cleanItems) await client.query('INSERT INTO store_order_items(order_id,product_id,product_name,quantity,unit_price) VALUES($1,$2,$3,$4,$5)',[orderId,item.id,item.name,item.qty,item.price]);
        await client.query('COMMIT');
      } else {
        const all=JSON.parse(fs.readFileSync(ORDERS,'utf8'));
        all.push({id:orderId,createdAt:new Date().toISOString(),name,phone,address,items:cleanItems,total,status:'received'});
        fs.writeFileSync(ORDERS,JSON.stringify(all,null,2));
      }
      return send(res,201,{ok:true,orderId,message:'ऑर्डर अनुरोध दर्ज हो गया। दुकान से पुष्टि के बाद ही ऑर्डर पक्का होगा।'});
    } catch(e) {
      if(client) await client.query('ROLLBACK').catch(()=>{});
      console.error('Order save failed:',e.message);
      return send(res,500,{error:'ऑर्डर दर्ज नहीं हो सका। दोबारा कोशिश करें।'});
    } finally { if(client) client.release(); }
  }
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(PUBLIC, pathname));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res,403,'Forbidden','text/plain');
  fs.readFile(file,(err,buf)=>{
    if(err) return send(res,404,'Not found','text/plain; charset=utf-8');
    const ext=path.extname(file);
    const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
    send(res,200,buf,types[ext]||'application/octet-stream');
  });
});
server.listen(PORT,'0.0.0.0',()=>console.log('Store server listening on '+PORT));
if (pool) initDatabase().catch(err=>{dbError=err.message;console.error('PostgreSQL initialization failed:',dbError);});
process.on('SIGTERM',async()=>{if(pool)await pool.end();server.close(()=>process.exit(0));});
