export const schema={
 Settings:["key","value"], Menu:["id","name","category","price_paise","active"],
 Stock:["id","name","unit","location","opening_quantity","reorder_level"],
 Recipes:["product_id","stock_id","quantity"],
 Accounts:["id","name","role","code_hash","active"],
 Sessions:["token_hash","account_id","expires_at"],
 Events:["id","timestamp","actor_id","type","order_id","customer_id","amount_paise","method","status","details_json"]
};
export const seed={
 Settings:[["cafe_name","The Reel Company"],["upi_id",""],["currency","INR"]],
 Menu:[["p1","Cappuccino","Coffee",12000,true],["p2","Iced latte","Coffee",16000,true],["p3","Espresso","Coffee",9000,true],["p4","Chocolate shake","Drinks",18000,true],["p5","Veg sandwich","Food",15000,true],["p6","French fries","Food",10000,true],["p7","Chocolate brownie","Dessert",13000,true],["p8","Lemon iced tea","Drinks",11000,true]],
 Stock:[["s1","Milk","ml","Refrigerator",12000,2000],["s2","Coffee beans","g","Stockroom",800,1000],["s3","Bread","slices","Kitchen",80,12],["s4","Potatoes","g","Kitchen",5000,1000],["s5","Chocolate","g","Stockroom",1500,250],["s6","Tea","g","Stockroom",600,100],["s7","Lemons","pcs","Refrigerator",20,5],["s8","Brownies","pcs","Kitchen",16,4]],
 Recipes:[["p1","s1",180],["p1","s2",18],["p2","s1",220],["p2","s2",18],["p3","s2",18],["p4","s1",250],["p4","s5",40],["p5","s3",2],["p6","s4",200],["p7","s8",1],["p8","s6",8],["p8","s7",1]],
 Accounts:[],Sessions:[],Events:[]
};
export const money=n=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(n)/100);
export const statusSteps=["Placed","Preparing","Ready","Completed"];
export function records(rows,headers){return rows.filter(r=>r[0]!==""&&r[0]!=null).map(row=>Object.fromEntries(headers.map((h,i)=>[h,row[i]??""])))}
export function tablesFromSeed(){return Object.fromEntries(Object.entries(schema).map(([name,h])=>[name,records(seed[name]||[],h)]))}
function must(ok,msg){if(!ok)throw new Error(msg)}
function text(v,max=120){return String(v??"").trim().slice(0,max)}
function validMoney(v){return Number.isSafeInteger(v)&&v>=0&&v<=100000000}
function positive(v){return Number.isFinite(v)&&v>0&&v<=1000000}
// Office statements group order dates in Indian Standard Time. Amounts are integer paise.
export function orderMonth(value){
 const timestamp=Date.parse(value);return Number.isFinite(timestamp)?new Date(timestamp+19800000).toISOString().slice(0,7):"";
}
export function validMonth(month){return typeof month==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)}
export function employeeStatement(orders,customerId,month=""){
 const selected=orders.filter(o=>o.customerId===customerId&&o.status!=="Cancelled"&&(!month||orderMonth(o.createdAt)===month));
 const rows=selected.slice().sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt))||a.id.localeCompare(b.id));
 const total=rows.reduce((n,o)=>n+o.total,0),paid=rows.reduce((n,o)=>n+o.paid,0);
 return {orders:rows,total,paid,due:total-paid,count:rows.length};
}
export function derive(tables){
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
export function view(tables,user){
 const s=derive(tables), staff=user.role!=="user";
 const safeUser={id:user.id,name:user.name,role:user.role};
 return {user:safeUser,menu:s.menu.filter(m=>staff||m.active===true||String(m.active).toLowerCase()==="true"),settings:{cafe_name:s.settings.cafe_name,upi_id:s.settings.upi_id,currency:"INR"},orders:staff?s.orders:s.orders.filter(o=>o.customerId===user.id).map(({stockUse,batchId,...o})=>o),
 ...(staff?{stock:s.stock,moves:s.moves,payments:s.payments,customers:tables.Accounts.filter(a=>a.role==="user"&&String(a.active)!=="false").map(({id,name})=>({id,name}))}:{}),
 ...(user.role==="owner"?{audit:s.audit,accounts:tables.Accounts.map(({id,name,role,active})=>({id,name,role,active}))}:{})};
}
export function mutate(tables,user,action,p,meta){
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
