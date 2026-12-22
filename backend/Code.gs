const schema={
 Settings:["key","value"], Menu:["id","name","category","price_paise","active"],
 Stock:["id","name","unit","location","opening_quantity","reorder_level"],
 Recipes:["product_id","stock_id","quantity"],
 Accounts:["id","name","role","code_hash","active"],
 Sessions:["token_hash","account_id","expires_at"],
 Events:["id","timestamp","actor_id","type","order_id","customer_id","amount_paise","method","status","details_json"]
};
const seed={
 Settings:[["cafe_name","The Reel Company"],["upi_id",""],["currency","INR"]],
 Menu:[["p1","Cappuccino","Coffee",12000,true],["p2","Iced latte","Coffee",16000,true],["p3","Espresso","Coffee",9000,true],["p4","Chocolate shake","Drinks",18000,true],["p5","Veg sandwich","Food",15000,true],["p6","French fries","Food",10000,true],["p7","Chocolate brownie","Dessert",13000,true],["p8","Lemon iced tea","Drinks",11000,true]],
 Stock:[["s1","Milk","ml","Refrigerator",12000,2000],["s2","Coffee beans","g","Stockroom",800,1000],["s3","Bread","slices","Kitchen",80,12],["s4","Potatoes","g","Kitchen",5000,1000],["s5","Chocolate","g","Stockroom",1500,250],["s6","Tea","g","Stockroom",600,100],["s7","Lemons","pcs","Refrigerator",20,5],["s8","Brownies","pcs","Kitchen",16,4]],
 Recipes:[["p1","s1",180],["p1","s2",18],["p2","s1",220],["p2","s2",18],["p3","s2",18],["p4","s1",250],["p4","s5",40],["p5","s3",2],["p6","s4",200],["p7","s8",1],["p8","s6",8],["p8","s7",1]],
 Accounts:[],Sessions:[],Events:[]
};
const money=n=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(n)/100);
const statusSteps=["Placed","Preparing","Ready","Completed"];
function records(rows,headers){return rows.filter(r=>r[0]!==""&&r[0]!=null).map(row=>Object.fromEntries(headers.map((h,i)=>[h,row[i]??""])))}
function tablesFromSeed(){return Object.fromEntries(Object.entries(schema).map(([name,h])=>[name,records(seed[name]||[],h)]))}
function must(ok,msg){if(!ok)throw new Error(msg)}
function text(v,max=120){return String(v??"").trim().slice(0,max)}
function validMoney(v){return Number.isSafeInteger(v)&&v>=0&&v<=100000000}
function positive(v){return Number.isFinite(v)&&v>0&&v<=1000000}
// Office statements group order dates in Indian Standard Time. Amounts are integer paise.
function orderMonth(value){
 const timestamp=Date.parse(value);return Number.isFinite(timestamp)?new Date(timestamp+19800000).toISOString().slice(0,7):"";
}
function validMonth(month){return typeof month==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)}
function employeeStatement(orders,customerId,month=""){
 const selected=orders.filter(o=>o.customerId===customerId&&o.status!=="Cancelled"&&(!month||orderMonth(o.createdAt)===month));
 const rows=selected.slice().sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt))||a.id.localeCompare(b.id));
 const total=rows.reduce((n,o)=>n+o.total,0),paid=rows.reduce((n,o)=>n+o.paid,0);
 return {orders:rows,total,paid,due:total-paid,count:rows.length};
}
function derive(tables){
 const menu=tables.Menu.map(x=>({...x,price_paise:Number(x.price_paise)})),stock=tables.Stock.map(x=>({...x,quantity:Number(x.opening_quantity),reorder_level:Number(x.reorder_level)}));
 const settings=Object.fromEntries(tables.Settings.map(x=>[x.key,x.value]));
 const orders=[],payments=[],moves=[],audit=tables.Events.map(ev=>({...ev,details_json:undefined}));
 // A batch is one append-only Sheets row; expand its child orders only for projection.
 const expanded=tables.Events.flatMap(ev=>{
  if(ev.type!=="order_batch")return [ev];
  const d=typeof ev.details_json==="string"?JSON.parse(ev.details_json):ev.details_json;
  return d.orders.map(o=>({...o,batchId:ev.order_id}));
 });
 for(const ev of expanded){
  const d=typeof ev.details_json==="string"?JSON.parse(ev.details_json||"{}"):ev.details_json||{};
  const o=orders.find(o=>o.id===ev.order_id);
  if(ev.type==="order"){
   orders.push({id:ev.order_id,createdAt:ev.timestamp,customerId:ev.customer_id,customer:d.customer,items:d.items,total:Number(ev.amount_paise),paid:0,status:"Placed",mode:d.mode,table:d.table,method:ev.method,stockUse:d.stockUse,payments:[],batchId:ev.batchId||""});
   for(const u of d.stockUse){const s=stock.find(s=>s.id===u.id);if(s)s.quantity-=u.qty}
  }else if(ev.type==="status"&&o){
   o.status=ev.status;if(ev.status==="Cancelled")o.cancelledAt=ev.timestamp;if(ev.status==="Cancelled")for(const u of o.stockUse){const s=stock.find(s=>s.id===u.id);if(s)s.quantity+=u.qty}
  }else if(ev.type==="payment"&&o){
   const p={id:ev.id,orderId:o.id,amount:Number(ev.amount_paise),method:ev.method,reference:d.reference,time:ev.timestamp};o.paid+=p.amount;o.payments.push(p);payments.push(p)
  }else if(ev.type==="settlement"){
   const p={id:ev.id,customerId:ev.customer_id,amount:Number(ev.amount_paise),method:ev.method,reference:d.reference,time:ev.timestamp,month:d.month,allocations:d.allocations};
   for(const a of d.allocations){const target=orders.find(o=>o.id===a.orderId);if(target){target.paid+=a.amount;target.payments.push({id:ev.id,orderId:target.id,amount:a.amount,method:ev.method,reference:d.reference,time:ev.timestamp,settlement:true})}}
   payments.push(p);
  }else if(ev.type==="stock"){
   const s=stock.find(s=>s.id===d.stockId);if(s)s.quantity+=d.delta;
   moves.push({id:ev.id,time:ev.timestamp,...d})
  }else if(ev.type==="menu"){
   const p=menu.find(p=>p.id===d.id);if(p)Object.assign(p,d);else menu.push(d)
  }else if(ev.type==="settings"){Object.assign(settings,d)}
 }
 return {menu,stock,settings,orders,payments,moves,audit};
}
function view(tables,user){
 const s=derive(tables), staff=user.role!=="user";
 const safeUser={id:user.id,name:user.name,role:user.role};
 return {user:safeUser,menu:s.menu.filter(m=>staff||m.active===true||String(m.active).toLowerCase()==="true"),settings:{cafe_name:s.settings.cafe_name,upi_id:s.settings.upi_id,currency:"INR"},orders:staff?s.orders:s.orders.filter(o=>o.customerId===user.id).map(({stockUse,batchId,...o})=>o),
 ...(staff?{stock:s.stock,moves:s.moves,payments:s.payments,customers:tables.Accounts.filter(a=>a.role==="user"&&String(a.active)!=="false").map(({id,name})=>({id,name}))}:{}),
 ...(user.role==="owner"?{sync:syncState_(tables),audit:s.audit,accounts:tables.Accounts.map(({id,name,role,active})=>({id,name,role,active}))}:{})};
}
function mutate(tables,user,action,p,meta){
 const s=derive(tables), staff=user.role==="owner"||user.role==="worker",owner=user.role==="owner";
 must(user&&["owner","worker","user"].includes(user.role),"Sign in required");
 const reqId=text(p.requestId,80);must(/^[a-zA-Z0-9_-]{8,80}$/.test(reqId),"Invalid request ID");
 if(tables.Events.some(e=>e.id===reqId&&e.actor_id===user.id))return {duplicate:true};
 const event={id:reqId,timestamp:meta.now,actor_id:user.id,type:"",order_id:"",customer_id:"",amount_paise:0,method:"",status:"",details_json:"{}"};
 const put=(type,d)=>{event.type=type;event.details_json=JSON.stringify(d);must(event.details_json.length<=45000,"Transaction too large; split it into smaller groups");return event};
 if(action==="createBatch"){
  must(staff,"Not authorized");must(Array.isArray(p.orders)&&p.orders.length>=2&&p.orders.length<=10,"Choose 2–10 employees");
  const ids=p.orders.map(x=>x.customerId);must(ids.every(id=>typeof id==="string"&&id)&&new Set(ids).size===ids.length,"Choose distinct registered employees");
  must(ids.every(id=>tables.Accounts.some(a=>a.id===id&&a.role==="user"&&String(a.active)!=="false")),"Customer not found");
  const working={...tables,Events:tables.Events.slice()},children=[];
  for(let i=0;i<p.orders.length;i++){
   const child=p.orders[i],id=meta.orderId+"-"+String(i+1).padStart(2,"0");
   const entry=mutate(working,user,"createOrder",{requestId:("child_"+reqId.slice(0,58)+"_"+i),customerId:child.customerId,items:child.items,method:child.method||p.method,mode:p.mode,table:p.table},{...meta,orderId:id});
   must(!entry.duplicate,"Duplicate child order");working.Events.push(entry);children.push(entry);
  }
  event.order_id=meta.orderId;event.amount_paise=children.reduce((n,o)=>n+o.amount_paise,0);must(validMoney(event.amount_paise),"Batch total too large");
  event.status="Placed";event.method="Batch";return put("order_batch",{orders:children});
 }
 if(action==="settleEmployee"){
  must(staff,"Not authorized");const account=tables.Accounts.find(a=>a.id===p.customerId&&a.role==="user");must(account,"Employee not found");
  const month=p.month==null?"":p.month;must(month===""||validMonth(month),"Invalid statement month");
  const statement=employeeStatement(s.orders,account.id,month),amount=Number(p.amount);
  must(validMoney(amount)&&amount>0&&amount<=statement.due,"Payment exceeds outstanding amount");
  must(["Cash","UPI","Card"].includes(p.method),"Invalid payment method");const reference=text(p.reference,100);
  must(p.method==="Cash"||reference.length>=4,"Enter verified payment reference");
  if(p.method!=="Cash")must(!s.payments.some(x=>x.method===p.method&&String(x.reference).toUpperCase()===reference.toUpperCase()),"Payment reference already recorded");
  let remaining=amount;const allocations=[];
  for(const o of statement.orders){const applied=Math.min(remaining,o.total-o.paid);if(applied>0){allocations.push({orderId:o.id,amount:applied});remaining-=applied}if(!remaining)break}
  must(remaining===0,"Could not allocate payment");event.customer_id=account.id;event.amount_paise=amount;event.method=p.method;return put("settlement",{month,reference,allocations});
 }
 if(action==="createOrder"){
  must(Array.isArray(p.items)&&p.items.length>0&&p.items.length<=30,"Add at least one product");
  const quantities=new Map();for(const x of p.items){must(Number.isInteger(x.qty)&&x.qty>0&&x.qty<=50,"Invalid quantity");quantities.set(x.id,(quantities.get(x.id)||0)+x.qty)}
  const items=[],used={};let total=0;
  for(const [id,qty] of quantities){must(qty<=50,"Quantity limit exceeded");const m=s.menu.find(x=>x.id===id);must(m&&(m.active===true||String(m.active).toLowerCase()==="true")&&validMoney(m.price_paise),"Product unavailable");items.push({id,name:m.name,price:m.price_paise,qty});total+=m.price_paise*qty;
   for(const r of tables.Recipes.filter(r=>r.product_id===id)){const q=Number(r.quantity)*qty;must(positive(q),"Invalid recipe");used[r.stock_id]=(used[r.stock_id]||0)+q}}
  must(validMoney(total)&&total>0,"Invalid order total");
  const stockUse=Object.entries(used).map(([id,qty])=>({id,qty}));for(const u of stockUse){const st=s.stock.find(i=>i.id===u.id);must(st&&st.quantity>=u.qty,"Insufficient stock for one or more items")}
  const selected=staff&&p.customerId?tables.Accounts.find(a=>a.id===p.customerId&&a.role==="user"&&String(a.active)!=="false"):null;
  must(!staff||!p.customerId||selected,"Customer not found");
  const method=text(p.method,20);must(["Cash","UPI","Pay later","Card"].includes(method),"Choose payment method");if(method==="Pay later")must(staff||user.role==="user","Pay later requires customer");
  const customerId=staff?(selected?.id||""):user.id;const customer=staff?(selected?.name||text(p.customer)||"Walk-in"):user.name;
  must(method!=="Pay later"||customerId,"Select a registered customer for pay later");
  const mode=["Dine-in","Takeaway"].includes(p.mode)?p.mode:"Dine-in";
  event.order_id=meta.orderId;event.customer_id=customerId;event.amount_paise=total;event.status="Placed";event.method=method;
  return put("order",{items,customer,mode,table:mode==="Dine-in"?text(p.table,30):"",stockUse})
 }
 const order=s.orders.find(o=>o.id===p.orderId);
 if(action==="status"){
  must(staff&&order,"Not authorized");must(order.status!=="Cancelled"&&order.status!=="Completed","Order already closed");
  const next=statusSteps[statusSteps.indexOf(order.status)+1];
  must(p.status===next||(p.status==="Cancelled"&&order.status==="Placed"&&order.paid===0),"Invalid status transition");
  event.order_id=order.id;event.customer_id=order.customerId;event.status=p.status;return put("status",{});
 }
 if(action==="payment"){
  must(staff&&order&&order.status!=="Cancelled","Not authorized or order cancelled");
  const amount=Number(p.amount);must(validMoney(amount)&&amount>0&&amount<=order.total-order.paid,"Payment exceeds outstanding amount");
  must(["Cash","UPI","Card"].includes(p.method),"Invalid payment method");const reference=text(p.reference,100);
  must(p.method==="Cash"||reference.length>=4,"Enter verified payment reference");
  if(p.method!=="Cash")must(!s.payments.some(x=>x.method===p.method&&String(x.reference).toUpperCase()===reference.toUpperCase()),"Payment reference already recorded");
  event.order_id=order.id;event.customer_id=order.customerId;event.amount_paise=amount;event.method=p.method;return put("payment",{reference})
 }
 if(action==="stock"){
  must(staff,"Not authorized");const stock=s.stock.find(x=>x.id===p.stockId);const amount=Number(p.amount);
  must(stock&&positive(amount),"Invalid stock quantity");must(["Purchase","Wastage","Adjustment in","Adjustment out"].includes(p.reason),"Invalid movement");
  const delta=["Purchase","Adjustment in"].includes(p.reason)?amount:-amount;must(stock.quantity+delta>=0,"Stock cannot become negative");
  return put("stock",{stockId:stock.id,name:stock.name,delta,unit:stock.unit,reason:p.reason,note:text(p.note)})
 }
 if(action==="menu"){
  must(staff,"Not authorized");const id=text(p.id,60)||meta.entityId;const name=text(p.name);const category=text(p.category,50);const price=Number(p.price_paise);
  must(name&&category&&validMoney(price)&&price>0,"Enter a name, category and valid price");must(typeof p.active==="boolean","Invalid availability");
  return put("menu",{id,name,category,price_paise:price,active:p.active})
 }
 if(action==="settings"){
  must(owner,"Not authorized");const name=text(p.cafe_name,60),upi=text(p.upi_id,100);must(name,"Café name required");must(!upi||/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(upi),"Invalid UPI ID");
  return put("settings",{cafe_name:name,upi_id:upi})
 }
 throw new Error("Unknown operation")
}

// Google Apps Script backend. Run setupCafe once from the spreadsheet-bound editor.
function setupCafe(){
 const ss=SpreadsheetApp.getActiveSpreadsheet();
 if(!ss)throw Error("Open Extensions > Apps Script from the database spreadsheet.");
 const props=PropertiesService.getScriptProperties();
 const existing=props.getProperty("SHEET_ID");if(existing&&existing!==ss.getId())throw Error("Backend already bound to a different sheet");
 props.setProperty("SHEET_ID",ss.getId());
 for(const name of Object.keys(schema)){
  let sh=ss.getSheetByName(name);
  if(!sh){sh=ss.insertSheet(name);sh.appendRow(schema[name]);if(seed[name].length)sh.getRange(2,1,seed[name].length,schema[name].length).setValues(seed[name]);sh.setFrozenRows(1)}
  const head=sh.getRange(1,1,1,schema[name].length).getValues()[0];if(JSON.stringify(head)!==JSON.stringify(schema[name]))throw Error("Incorrect headers in "+name);
 }
 if(load_().Accounts.some(a=>a.role==="owner"))throw Error("Owner is already configured. Do not run setup twice.");
 const code=random_(),secret=random_();
 props.setProperty("BRIDGE_SECRET",secret);
 append_("Accounts",{id:Utilities.getUuid(),name:"Owner",role:"owner",code_hash:hash_(code),active:true});
 console.log("Owner access code (save securely): "+code);
 console.log("Bridge secret (configure in Site runtime): "+secret);
}
function random_(){return Utilities.getUuid().replace(/-/g,"")+Utilities.getUuid().replace(/-/g,"")}
function hash_(s){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(s),Utilities.Charset.UTF_8).map(b=>("0"+(b&255).toString(16)).slice(-2)).join("")}
function safe_(s){return typeof s==="string"&&/^[=+@-]/.test(s)?"'"+s:s}
function sheet_(){const id=PropertiesService.getScriptProperties().getProperty("SHEET_ID");if(!id)throw Error("Run setupCafe before deployment");return SpreadsheetApp.openById(id)}
function load_(){const ss=sheet_();return Object.fromEntries(Object.entries(schema).map(([n,h])=>{const sh=ss.getSheetByName(n);if(!sh)throw Error("Missing database tab "+n);const nr=sh.getLastRow();return [n,nr>1?records(sh.getRange(2,1,nr-1,h.length).getValues(),h):[]]}))}
function append_(name,obj){sheet_().getSheetByName(name).appendRow(schema[name].map(h=>safe_(obj[h]??"")));SpreadsheetApp.flush()}
function json_(obj){return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON)}
function session_(tables,token){if(!/^[a-f0-9]{64}$/.test(String(token)))throw Error("Sign in required");const h=hash_(token);const s=tables.Sessions.find(x=>x.token_hash===h&&Date.parse(x.expires_at)>Date.now());const a=s&&tables.Accounts.find(x=>x.id===s.account_id&&String(x.active)!=="false");if(!a)throw Error("Session expired. Sign in again.");return a}
function doGet(){return json_({ok:true,service:"Cafe Counter",schemaVersion:2})}
function doPost(e){
 const lock=LockService.getScriptLock();let acquired=false;
 try{
  const raw=e&&e.postData&&e.postData.contents;if(!raw||raw.length>80000)throw Error("Invalid request");
  const p=JSON.parse(raw);const secret=PropertiesService.getScriptProperties().getProperty("BRIDGE_SECRET");if(!secret||p.bridgeSecret!==secret)throw Error("Unauthorized bridge");
  lock.waitLock(20000);acquired=true;const t=load_();
  if(p.action==="login"){
   const code=String(p.code||"");if(!/^[a-f0-9]{64}$/.test(code))throw Error("Invalid access code");
   const a=t.Accounts.find(a=>a.code_hash===hash_(code)&&String(a.active)!=="false");if(!a)throw Error("Invalid access code");
   const token=random_();append_("Sessions",{token_hash:hash_(token),account_id:a.id,expires_at:new Date(Date.now()+12*60*60*1000).toISOString()});return json_({ok:true,token,data:view(t,a)})
  }
  const user=session_(t,p.token);
  if(p.action==="logout"){
   const h=hash_(p.token),i=t.Sessions.findIndex(s=>s.token_hash===h);if(i>=0){const sh=sheet_().getSheetByName("Sessions");const vals=sh.getRange(2,1,sh.getLastRow()-1,1).getValues();const row=vals.findIndex(x=>x[0]===h);if(row>=0)sh.getRange(row+2,3).setValue("1970-01-01T00:00:00.000Z")}return json_({ok:true})
  }
  if(p.action==="rebuildLedger"){must(user.role==="owner","Not authorized");writeReports_(t);return json_({ok:true,data:view(t,user)})}
  if(p.action==="view")return json_({ok:true,data:view(t,user)});
  const args=p.args||{};
  if(p.action==="invite"){
   const role=String(args.role),name=text(args.name,80);must(name&&((user.role==="owner"&&["worker","user"].includes(role))||(user.role==="worker"&&role==="user")),"Not authorized");
   must(/^[a-zA-Z0-9_-]{8,80}$/.test(String(args.requestId)),"Invalid request ID");const id="invite-"+args.requestId;
   must(!t.Accounts.some(a=>a.id===id),"Account already created. Ask the owner to issue a replacement code if needed.");
   const code=random_(),a={id,name,role,active:true,code_hash:hash_(code)};append_("Accounts",a);t.Accounts.push(a);return json_({ok:true,code,data:view(t,user)})
  }
  const meta={now:new Date().toISOString(),orderId:"CC-"+Utilities.getUuid().slice(0,8).toUpperCase(),entityId:Utilities.getUuid()};
  const ev=mutate(t,user,p.action,args,meta);if(!ev.duplicate){append_("Events",ev);t.Events.push(ev)}
  return json_({ok:true,data:view(t,user),duplicate:!!ev.duplicate})
 }catch(err){return json_({ok:false,error:String(err&&err.message||"Request failed").slice(0,200)})}
 finally{if(acquired){try{SpreadsheetApp.flush()}catch(err){console.error("Sheet flush failed")}finally{lock.releaseLock()}}}
}

// Transaction dates are IST civil strings, independent of spreadsheet locale.
const reports_=[
 ["Employee Ledger","Transaction ID|Transaction Date|Transaction Time|Employee ID|Employee Name|Order ID|Transaction Type|Product Details|Debit|Credit|Running Balance|Payment Method|Payment Reference|Recorded By|Transaction Status",9,3,11],
 ["Employee Summary","Employee ID|Employee Name|Total Orders|Lifetime Expenses|Lifetime Payments|Total Outstanding Balance|Current Month Expenses|Current Month Payments|Current Month Outstanding|Last Order Date|Last Payment Date|Account Status|Last Updated At",4,6,6],
 ["Monthly Employee Statements","Statement Month|Employee ID|Employee Name|Opening Outstanding Balance|Total Orders During Month|New Charges|Payments Received During Month|Valid Adjustments|Closing Outstanding Balance|Last Updated At",6,4,9],
 ["Daily Cafe Summary","Date|Total Orders|Total Sales|Registered Employee Sales|Walk-in Sales|Cash Received|UPI Received|Card Received|New Credit Sales|Outstanding Balance|Cancellations|Last Updated At",3,8,10]
];
function civil_(date){
 const iso=new Date(new Date(date).getTime()+19800000).toISOString(),h=Number(iso.slice(11,13));
 return [iso.slice(0,7),iso.slice(0,10).split("-").reverse().join("/"),String(h%12||12).padStart(2,"0")+iso.slice(13,16)+(h<12?" AM":" PM")];
}
function project_(t,now){
 const [current,date,time]=civil_(now),stamp=date+" "+time;
 const people=new Map(),orders=new Map(),days=new Map(),ledger=[],summary=[],monthly=[],seen=new Set(),refs=new Set();
 const names=new Map(t.Accounts.map(a=>[a.id,a.name]));
 for(const a of t.Accounts.filter(a=>a.role==="user")){
  must(!people.has(a.id),"Duplicate employee ID");
  people.set(a.id,{a,count:0,due:0,sales:0,paid:0,months:new Map()});
 }
 const events=t.Events.flatMap(e=>{
  if(e.type!=="order_batch")return [e];
  const children=JSON.parse(e.details_json).orders;
  must(children.every(c=>c.type==="order")&&children.reduce((n,c)=>n+c.amount_paise,0)===Number(e.amount_paise),"Invalid batch");
  return children.map(c=>({...c,id:e.id+"/"+c.order_id}));
 }).sort((a,b)=>new Date(a.timestamp)-new Date(b.timestamp));
 let outstanding=0;
 for(const e of events){
  const charge=e.type==="order",cancel=e.type==="status"&&e.status==="Cancelled",settle=e.type==="settlement";
  if(!charge&&!cancel&&!settle&&e.type!=="payment")continue;
  const key=e.actor_id+":"+e.id;
  must(!seen.has(key),"Duplicate transaction");seen.add(key);
  const [month,day,clock]=civil_(e.timestamp),d=JSON.parse(e.details_json||"{}");
  const id=e.customer_id||"",p=people.get(id),bill=e.order_id;
  must(!id||p,"Unknown employee");
  if(!days.has(day))days.set(day,[day,0,0,0,0,0,0,0,0,0,0,stamp]);
  const row=days.get(day);
  let amount=Number(e.amount_paise),links=bill,products="",status="Confirmed";
  if(cancel){
   const o=orders.get(bill);
   must(o&&o.id===id&&o.left===o.total&&!o.cancelled,"Invalid cancellation");
   if(o.day!==day)o.close=o.close??o.left;amount=o.total;o.cancelled=true;o.left=0;row[10]++;
   if(o.line)o.line[14]="Cancelled";
   status="Reversed";
  }
  must(validMoney(amount)&&amount>0,"Invalid transaction amount");
  const sales=charge?amount:cancel?-amount:0,paid=charge||cancel?0:amount;
  if(charge){
   must(!orders.has(bill),"Duplicate bill");
   products=d.items.map(i=>i.name+" × "+i.qty).join(", ");
   orders.set(bill,{id,total:amount,left:amount,day});
   row[1]++;status="Unpaid";
  }else if(paid){
   const col=["Cash","UPI","Card"].indexOf(e.method);
   must(col>=0,"Invalid receipt");
   if(col){
    const ref=e.method+":"+text(d.reference,100).toUpperCase();
    must(d.reference&&!refs.has(ref),"Invalid receipt reference");refs.add(ref);
   }
   row[5+col]+=paid;
   const parts=settle?d.allocations:[{orderId:bill,amount}];
   must(parts.reduce((n,a)=>n+a.amount,0)===paid,"Allocation mismatch");
   links=parts.map(a=>{
    const o=orders.get(a.orderId);
    must(o&&o.id===id&&validMoney(a.amount)&&a.amount>0&&o.left>=a.amount,"Invalid payment allocation");
    if(o.day!==day)o.close=o.close??o.left;o.left-=a.amount;
    if(o.line)o.line[14]=o.left?"Partial":"Paid";
    return a.orderId;
   }).join(", ");
  }
  row[2]+=sales;row[id?3:4]+=sales;outstanding+=sales-paid;row[9]=outstanding;
  if(!p)continue;
  const m=p.months.get(month)||[0,0,0,0];p.months.set(month,m);
  if(charge){p.last=day;p.count++;m[0]++;m[1]+=amount}
  if(cancel){p.count--;m[3]-=amount}
  if(paid){p.receipt=day;m[2]+=paid}
  p.sales+=sales;p.paid+=paid;p.due+=sales-paid;
  const line=[key,day,clock,id,p.a.name,links,charge?"Order":cancel?"Cancellation":settle?"Settlement":"Payment",products,charge?amount:0,charge?0:amount,p.due,e.method||"",d.reference||"",names.get(e.actor_id)||e.actor_id,status];
  ledger.push(line);if(charge)orders.get(bill).line=line;
 }
 // Credit is the portion of today's registered bills still unpaid at day close.
 for(const o of orders.values())if(o.id)days.get(o.day)[8]+=o.close??o.left;
 const start=ledger.length?civil_(events.find(e=>e.customer_id&&e.type==="order").timestamp)[0]:current;
 for(const [id,p] of people){
  let balance=0;
  for(let k=start;k<=current;k=new Date(Date.UTC(+k.slice(0,4),+k.slice(5),1)).toISOString().slice(0,7)){
   const [count,gross,paid,adj]=p.months.get(k)||[0,0,0,0],opening=balance;
   balance+=gross-paid+adj;
   monthly.push(["Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[+k.slice(5)-1]+" "+k.slice(0,4),id,p.a.name,opening,count,gross,paid,adj,balance,stamp]);
   if(k===current)summary.push([id,p.a.name,p.count,p.sales,p.paid,p.due,gross+adj,paid,balance,p.last||"",p.receipt||"",String(p.a.active)==="false"?"Inactive":"Active",stamp]);
  }
  must(balance===p.due,"Monthly mismatch");
 }
 return [ledger,summary,monthly,Array.from(days.values())];
}
function revision_(t){return [t.Events.length,t.Accounts.length,civil_(new Date())[0]].join("/")}
function syncState_(t){
 try{
  const [rev,at]=String(PropertiesService.getScriptProperties().getProperty("LEDGER_SYNC")||"").split("|");
  return {pending:rev!==revision_(t),at:at||""};
 }catch{return {pending:true}}
}
function writeReports_(t){
 const ss=sheet_(),props=PropertiesService.getScriptProperties(),now=new Date(),rev=revision_(t);
 props.setProperty("LEDGER_SYNC","pending|"+(syncState_(t).at||""));
 for(const [name,h] of Object.entries(schema)){
  must(JSON.stringify(ss.getSheetByName(name).getRange(1,1,1,h.length).getValues()[0])===JSON.stringify(h),"Check source headers "+name);
 }
 const data=project_(t,now);
 const tabs=reports_.map(([name,labels])=>{
  const sh=ss.getSheetByName(name),h=labels.split("|");
  if(sh&&sh.getLastRow())must(sh.getLastColumn()===h.length&&JSON.stringify(sh.getRange(1,1,1,h.length).getValues()[0])===JSON.stringify(h),"Check report headers "+name);
  return sh;
 });
 reports_.forEach(([name,labels,first,width,balance],i)=>{
  const sh=tabs[i]||ss.insertSheet(name),headers=labels.split("|"),n=headers.length;
  const rows=data[i].map(r=>r.map((v,j)=>j+1>=first&&j+1<first+width||i===2&&j===3?v/100:safe_(v)));
  const size=Math.max(2,rows.length+1),old=sh.getLastRow(),limit=sh.getMaxRows();
  if(limit<size)sh.insertRowsAfter(limit,size-limit);
  if(sh.getFilter())sh.getFilter().remove();
  const range=sh.getRange(1,1,size,n);
  if(!old||limit<size||sh.getFrozenRows()!==1){
   const full=sh.getRange(1,1,sh.getMaxRows(),n);
   full.setNumberFormat("@");
   full.offset(1,first-1,sh.getMaxRows()-1,width).setNumberFormat('"₹"#,##0.00;[Red]-"₹"#,##0.00');
   if(i===2)sh.getRange(2,4,sh.getMaxRows()-1,1).setNumberFormat('"₹"#,##0.00');
   const due=sh.getRange(2,balance,sh.getMaxRows()-1,1);
   sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(0).setFontColor("#b42318").setRanges([due]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenNumberEqualTo(0).setFontColor("#067647").setRanges([due]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied("=ISEVEN(ROW())").setBackground("#eff6f4").setRanges([full]).build()
   ]);
   sh.setFrozenRows(1);sh.setColumnWidths(1,n,205);
   if(!i){sh.setColumnWidth(1,430);sh.setColumnWidth(8,350)}
   sh.getRange(1,1,1,n).setFontWeight("bold").setBackground("#163e37").setFontColor("#ffffff");
   if(!sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length)sh.protect().setWarningOnly(true);
  }
  sh.getRange(1,1,rows.length+1,n).setValues([headers,...rows]);
  if(old>rows.length+1)sh.getRange(rows.length+2,1,old-rows.length-1,n).clearContent();
  range.createFilter();
 });
 SpreadsheetApp.flush();
 props.setProperty("LEDGER_SYNC",rev+"|"+now.toISOString());
}
function lockedLedger_(job){
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{return job()}finally{lock.releaseLock()}
}
function setupEmployeeLedger(){
 lockedLedger_(()=>{
  const bound=SpreadsheetApp.getActiveSpreadsheet();
  must(bound&&bound.getId()===sheet_().getId(),"Check SHEET_ID against bound spreadsheet");
  writeReports_(load_());
  installOnce_("syncEmployeeLedger",false);
 });
}
function rebuildEmployeeLedger(){lockedLedger_(()=>writeReports_(load_()))}
function syncEmployeeLedger(){
 lockedLedger_(()=>{
  const ss=sheet_();
  const t={Events:{length:ss.getSheetByName("Events").getLastRow()-1},Accounts:{length:ss.getSheetByName("Accounts").getLastRow()-1}};
  if(syncState_(t).pending)writeReports_(load_());
 });
}
function installOnce_(handler,daily){
 if(ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()===handler))return;
 const timer=ScriptApp.newTrigger(handler).timeBased();
 if(daily)timer.everyDays(1).atHour(3).inTimezone("Asia/Kolkata").create();
 else timer.everyMinutes(1).create();
}
function installLedgerReconciliation(){lockedLedger_(()=>installOnce_("rebuildEmployeeLedger",true))}
