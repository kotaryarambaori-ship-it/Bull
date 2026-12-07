const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const ORDERS = path.join(DATA, 'orders.json');
const PORT = process.env.PORT || 3000;
fs.mkdirSync(DATA, { recursive: true });
if (!fs.existsSync(ORDERS)) fs.writeFileSync(ORDERS, '[]');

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

function send(res, code, data, type='application/json; charset=utf-8') {
  res.writeHead(code, {'Content-Type':type,'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'});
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
  if (req.method === 'OPTIONS') return send(res,204,{});
  if (url.pathname === '/api/health') return send(res,200,{ok:true,service:'Rakesh General Store API'});
  if (url.pathname === '/api/products' && req.method === 'GET') return send(res,200,{products,priceNote:'दिखाई गई कीमतें केवल नमूना हैं; दुकान से पुष्टि करें।'});
  if (url.pathname === '/api/orders' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const name = String(body.name||'').trim(), phone=String(body.phone||'').trim(), address=String(body.address||'').trim();
      if (!name || !phone || !address || !Array.isArray(body.items) || !body.items.length) return send(res,400,{error:'नाम, फोन, पता और सामान भरें।'});
      if (name.length>80 || phone.length>20 || address.length>400) return send(res,400,{error:'दी गई जानकारी बहुत लंबी है।'});
      const cleanItems = body.items.map(i=>({id:String(i.id||''),name:String(i.name||'').slice(0,100),qty:Math.max(1,Math.min(99,Number(i.qty)||1)),price:Math.max(0,Number(i.price)||0)}));
      const order = {id:'RK'+Date.now().toString().slice(-8),createdAt:new Date().toISOString(),name,phone,address,items:cleanItems,total:cleanItems.reduce((s,i)=>s+i.price*i.qty,0),status:'received'};
      const all = JSON.parse(fs.readFileSync(ORDERS,'utf8')); all.push(order); fs.writeFileSync(ORDERS,JSON.stringify(all,null,2));
      return send(res,201,{ok:true,orderId:order.id,message:'ऑर्डर अनुरोध दर्ज हो गया। दुकान से पुष्टि के बाद ही ऑर्डर पक्का होगा।'});
    } catch(e) { return send(res,400,{error:'ऑर्डर दर्ज नहीं हो सका। दोबारा कोशिश करें।'}); }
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