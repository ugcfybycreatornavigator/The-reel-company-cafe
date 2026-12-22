import assert from "node:assert/strict";
import {test} from "node:test";
import {tablesFromSeed,view,mutate,derive,employeeStatement,orderMonth} from "../lib/cafe-core.mjs";
import {qrPath} from "../lib/qr-code.mjs";
const owner={id:"owner",name:"Owner",role:"owner",active:true},worker={id:"worker",name:"Worker",role:"worker",active:true},user={id:"c1",name:"Customer 1",role:"user",active:true},other={id:"c2",name:"Customer 2",role:"user",active:true};
function setup(){const t=tablesFromSeed();t.Accounts=[owner,worker,user,other];let n=0;const run=(u,a,p)=>{let id="req_"+String(++n).padStart(8,"0");let e=mutate(t,u,a,{...p,requestId:p.requestId||id},{now:new Date().toISOString(),orderId:"CC-"+n,entityId:"entity-"+n});if(!e.duplicate)t.Events.push(e);return e};return {t,run}}
const place=(run,u=user,extra={})=>run(u,"createOrder",{items:[{id:"p1",qty:2},{id:"p5",qty:1}],mode:"Dine-in",method:"UPI",table:"Table 01",...extra});
test("prices are authoritative and recipe consumption correct",()=>{let {t,run}=setup();let e=place(run,user,{total:1,price:1});assert.equal(e.amount_paise,39000);assert.equal(derive(t).stock.find(s=>s.id==="s1").quantity,11640);assert.equal(derive(t).stock.find(s=>s.id==="s2").quantity,764);assert.equal(derive(t).stock.find(s=>s.id==="s3").quantity,78)});
test("customer data isolated and privileged mutations denied",()=>{let {t,run}=setup();let e=place(run);place(run,other);let v=view(t,user);assert.equal(v.orders.length,1);assert.equal(v.orders[0].id,e.order_id);assert.equal(v.stock,undefined);assert.equal(v.accounts,undefined);assert.throws(()=>run(user,"payment",{orderId:e.order_id,method:"Cash",amount:100}),/authorized/);assert.throws(()=>run(user,"status",{orderId:e.order_id,status:"Ready"}),/authorized/);assert.throws(()=>run(user,"menu",{name:"x",category:"x",price_paise:100,active:true}),/authorized/)});
test("partial and split payments, overpayment and reused references",()=>{let {t,run}=setup();let e=place(run);run(worker,"payment",{orderId:e.order_id,amount:10000,method:"Cash"});run(worker,"payment",{orderId:e.order_id,amount:10000,method:"UPI",reference:"ABC123"});assert.throws(()=>run(worker,"payment",{orderId:e.order_id,amount:30000,method:"Cash"}),/exceeds/);assert.throws(()=>run(worker,"payment",{orderId:e.order_id,amount:100,method:"UPI",reference:"ABC123"}),/already recorded/);run(owner,"payment",{orderId:e.order_id,amount:19000,method:"Card",reference:"CARD123"});assert.equal(derive(t).orders[0].paid,39000)});
test("valid status sequence and cancellation restores stock",()=>{let {t,run}=setup();let e=place(run);assert.throws(()=>run(worker,"status",{orderId:e.order_id,status:"Ready"}),/transition/);run(worker,"status",{orderId:e.order_id,status:"Cancelled"});assert.equal(derive(t).stock.find(s=>s.id==="s1").quantity,12000);assert.throws(()=>run(worker,"payment",{orderId:e.order_id,amount:100,method:"Cash"}),/cancelled/)});
test("inventory prevents oversell and negative quantity, logs purchase",()=>{let {t,run}=setup();assert.throws(()=>place(run,user,{items:[{id:"p7",qty:17}]}),/stock/);assert.throws(()=>run(worker,"stock",{stockId:"s7",amount:30,reason:"Wastage"}),/negative/);run(worker,"stock",{stockId:"s7",amount:5,reason:"Purchase"});assert.equal(derive(t).stock.find(s=>s.id==="s7").quantity,25)});
test("idempotent same actor requests",()=>{let {t,run}=setup();place(run,user,{requestId:"idempotent_123"});let e=place(run,user,{requestId:"idempotent_123"});assert.equal(e.duplicate,true);assert.equal(derive(t).orders.length,1)});
test("pay later requires registered customer on staff POS",()=>{let {run}=setup();assert.throws(()=>place(run,worker,{method:"Pay later"}),/registered/);assert.equal(place(run,worker,{method:"Pay later",customerId:user.id}).customer_id,user.id)});
test("QR generation encodes different payloads",()=>{let a=qrPath("DEMO:CC-1:39000"),b=qrPath("DEMO:CC-2:12000");assert.ok(a.path.length>100);assert.notEqual(a.path,b.path)});
test("group order atomically creates distinct employee bills with their own items and payment preferences",()=>{
 const {t,run}=setup();const batch=run(worker,"createBatch",{orders:[{customerId:user.id,items:[{id:"p1",qty:2}],method:"Pay later"},{customerId:other.id,items:[{id:"p5",qty:1}],method:"UPI"}],mode:"Dine-in"});
 assert.equal(t.Events.length,1);assert.equal(batch.type,"order_batch");assert.equal(batch.amount_paise,39000);
 const s=derive(t);assert.equal(s.orders.length,2);assert.equal(s.orders[0].total,24000);assert.equal(s.orders[1].total,15000);assert.equal(s.orders[0].batchId,s.orders[1].batchId);
 assert.equal(s.stock.find(x=>x.id==="s1").quantity,11640);assert.equal(s.stock.find(x=>x.id==="s3").quantity,78);
 for(const employee of [user,other]){const v=view(t,employee);assert.equal(v.orders.length,1);assert.equal(v.orders[0].customerId,employee.id);assert.equal(v.orders[0].batchId,undefined);assert.equal(v.payments,undefined)}
 run(worker,"status",{orderId:s.orders[1].id,status:"Cancelled"});assert.equal(derive(t).stock.find(x=>x.id==="s3").quantity,80);
 assert.equal(derive(t).stock.find(x=>x.id==="s1").quantity,11640);
});
test("invalid or unauthorized batch makes no change, including combined stock oversell",()=>{
 const {t,run}=setup();const group={orders:[{customerId:user.id,items:[{id:"p7",qty:9}],method:"Cash"},{customerId:other.id,items:[{id:"p7",qty:9}],method:"Pay later"}]};
 assert.throws(()=>run(user,"createBatch",group),/authorized/);assert.throws(()=>run(worker,"createBatch",group),/stock/);
 assert.throws(()=>run(worker,"createBatch",{orders:[group.orders[0],group.orders[0]]}),/distinct/);
 assert.throws(()=>run(worker,"createBatch",{orders:[group.orders[0],{...group.orders[1],customerId:"missing"}]}),/Customer not found/);
 assert.equal(t.Events.length,0);assert.equal(derive(t).stock.find(x=>x.id==="s8").quantity,16);
});
test("batch retry uses one event and never duplicates bills",()=>{const {t,run}=setup();const p={requestId:"batch_retry_0001",orders:[{customerId:user.id,items:[{id:"p1",qty:1}],method:"Cash"},{customerId:other.id,items:[{id:"p1",qty:1}],method:"Cash"}]};run(worker,"createBatch",p);assert.equal(run(worker,"createBatch",p).duplicate,true);assert.equal(derive(t).orders.length,2);});
test("consolidated partial payment allocates oldest first, uses one reference and preserves other employee balance",()=>{
 const {t,run}=setup(),a=place(run,worker,{customerId:user.id}),b=place(run,worker,{customerId:user.id}),c=place(run,worker,{customerId:other.id});
 const month=orderMonth(a.timestamp);const p={customerId:user.id,month,amount:40000,method:"UPI",reference:"UPI-CONSOLIDATED-01"};
 assert.throws(()=>run(user,"settleEmployee",p),/authorized/);const e=run(worker,"settleEmployee",p);assert.equal(e.amount_paise,40000);
 const o=derive(t);const sorted=employeeStatement(o.orders,user.id,month);assert.equal(sorted.orders[0].paid,39000);assert.equal(sorted.orders[1].paid,1000);assert.equal(sorted.due,38000);assert.equal(o.orders.find(z=>z.id===c.order_id).paid,0);assert.equal(o.payments.length,1);
 assert.throws(()=>run(worker,"payment",{orderId:b.order_id,amount:100,method:"UPI",reference:p.reference}),/already recorded/);
 assert.throws(()=>run(worker,"settleEmployee",{...p,amount:38001,method:"Cash"}),/exceeds/);
 run(worker,"settleEmployee",{...p,amount:38000,method:"Cash",reference:""});assert.equal(employeeStatement(derive(t).orders,user.id,month).due,0);
});
test("statement buckets use IST order month, exclude cancellations and show current amount paid",()=>{
 const orders=[{id:"A",customerId:"c1",createdAt:"2026-11-30T18:29:59Z",total:100,paid:10,status:"Completed"},{id:"B",customerId:"c1",createdAt:"2026-11-30T18:30:00Z",total:200,paid:125,status:"Ready"},{id:"C",customerId:"c1",createdAt:"2026-12-04T00:00:00Z",total:300,paid:0,status:"Cancelled"},{id:"D",customerId:"c2",createdAt:"2026-12-04T00:00:00Z",total:500,paid:0,status:"Placed"}];
 assert.equal(orderMonth(orders[0].createdAt),"2026-11");assert.equal(orderMonth(orders[1].createdAt),"2026-12");assert.deepEqual(employeeStatement(orders,"c1","2026-12"),{orders:[orders[1]],count:1,total:200,paid:125,due:75});assert.equal(employeeStatement(orders,"c1").due,165);
});

test("owner and worker can create, edit and list menu products; employees cannot edit and see only active products",()=>{
 const {t,run}=setup();
 const a=run(owner,"menu",{name:"Tea",category:"Drinks",price_paise:1500,active:true});
 const b=run(worker,"menu",{name:"Poha",category:"Food",price_paise:3000,active:true});
 const id=JSON.parse(b.details_json).id,ownerId=JSON.parse(a.details_json).id;
 assert.ok(view(t,worker).menu.some(x=>x.id===id&&x.name==="Poha"));
 assert.ok(view(t,owner).menu.some(x=>x.id===ownerId&&x.name==="Tea"));
 assert.ok(view(t,user).menu.some(x=>x.id===id));
 run(worker,"menu",{id,name:"Poha",category:"Food",price_paise:3500,active:false});
 assert.equal(view(t,owner).menu.find(x=>x.id===id).price_paise,3500);
 assert.equal(view(t,worker).menu.find(x=>x.id===id).active,false);
 assert.ok(!view(t,user).menu.some(x=>x.id===id));
 assert.throws(()=>run(user,"menu",{id,name:"Poha",category:"Food",price_paise:1,active:true}),/authorized/);
 assert.throws(()=>run(worker,"settings",{cafe_name:"Changed"}),/authorized/);
 assert.throws(()=>run(worker,"menu",{name:"Bad",category:"Food",price_paise:-5,active:true}),/valid price/);
});
