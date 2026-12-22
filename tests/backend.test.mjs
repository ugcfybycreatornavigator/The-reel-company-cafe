import {test} from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import crypto from "node:crypto";
import {schema,seed} from "../lib/cafe-core.mjs";
function setup(){
 const tables=Object.fromEntries(Object.entries(schema).map(([name,h])=>[name,[h,...structuredClone(seed[name])]]));
 const props=new Map([["SHEET_ID","test-sheet"],["BRIDGE_SECRET","test-secret"]]);let locked=false;
 const ss={getSheetByName:name=>tables[name]?{getLastRow:()=>tables[name].length,getRange:(row,col,n,m)=>({getValues:()=>tables[name].slice(row-1,row-1+n).map(a=>a.slice(col-1,col-1+m)),setValue:v=>{tables[name][row-1][col-1]=v}}),appendRow:r=>tables[name].push(r)}:null};
 const h=s=>crypto.createHash("sha256").update(s).digest("hex");const ownerCode="a".repeat(64),userCode="b".repeat(64);
 tables.Accounts.push(["o","Owner","owner",h(ownerCode),true],["u","Customer","user",h(userCode),true]);
 const globals={SpreadsheetApp:{openById:()=>ss,flush(){}},PropertiesService:{getScriptProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},LockService:{getScriptLock:()=>({waitLock(){assert.equal(locked,false);locked=true},releaseLock(){locked=false}})},Utilities:{getUuid:()=>crypto.randomUUID(),DigestAlgorithm:{SHA_256:1},Charset:{UTF_8:1},computeDigest:(alg,s)=>Array.from(crypto.createHash("sha256").update(s).digest())},ContentService:{MimeType:{JSON:"json"},createTextOutput:s=>({setMimeType:()=>s})},console};
 vm.createContext(globals);vm.runInContext(fs.readFileSync(new URL("../backend/Code.gs",import.meta.url),"utf8"),globals);
 function call(x){return JSON.parse(globals.doPost({postData:{contents:JSON.stringify({bridgeSecret:"test-secret",...x})}}))}
 return {tables,call,ownerCode,userCode,globals,ss,props}
}
test("Apps Script login, account isolation and verified role enforcement with mocked Sheets",()=>{let {tables,call,ownerCode,userCode}=setup();assert.equal(call({action:"login",code:ownerCode,bridgeSecret:"wrong"}).ok,false);const own=call({action:"login",code:ownerCode});const cust=call({action:"login",code:userCode});assert.equal(own.data.user.role,"owner");assert.equal(cust.data.user.role,"user");assert.equal(tables.Sessions.length,3);
 const o=call({action:"createOrder",token:cust.token,args:{requestId:"test_request_1",items:[{id:"p1",qty:1}],method:"Cash"}});assert.equal(o.ok,true);assert.equal(o.data.orders.length,1);assert.equal(tables.Events.length,2);
 const id=o.data.orders[0].id;assert.equal(call({action:"payment",token:cust.token,args:{requestId:"test_request_2",orderId:id,amount:12000,method:"Cash"}}).ok,false);
 const p=call({action:"payment",token:own.token,args:{requestId:"test_request_3",orderId:id,amount:12000,method:"Cash"}});assert.equal(p.ok,true);assert.equal(p.data.orders[0].paid,12000);
 assert.equal(call({action:"view",token:cust.token}).data.orders[0].paid,12000);assert.equal(call({action:"logout",token:cust.token}).ok,true);assert.equal(call({action:"view",token:cust.token}).ok,false);
});
test("Apps Script stores batch and consolidated payment as atomic Sheets events with isolated customer responses",()=>{
 const {tables,call,ownerCode,userCode}=setup();const owner=call({action:"login",code:ownerCode}),customer=call({action:"login",code:userCode});const invitation=call({action:"invite",token:owner.token,args:{requestId:"invite_test_01",role:"user",name:"Second employee"}});assert.equal(invitation.ok,true);const second=call({action:"login",code:invitation.code});
 const args={requestId:"batch_test_001",mode:"Dine-in",orders:[{customerId:"u",items:[{id:"p1",qty:1}],method:"Pay later"},{customerId:second.data.user.id,items:[{id:"p5",qty:1}],method:"Pay later"}]};
 assert.equal(call({action:"createBatch",token:customer.token,args}).ok,false);
 const result=call({action:"createBatch",token:owner.token,args});assert.equal(result.ok,true);assert.equal(tables.Events.length,2);assert.equal(result.data.orders.length,2);assert.equal(call({action:"createBatch",token:owner.token,args}).duplicate,true);
 const settle=call({action:"settleEmployee",token:owner.token,args:{requestId:"settle_test_001",customerId:"u",month:"",amount:12000,method:"Cash"}});assert.equal(settle.ok,true);assert.equal(tables.Events.length,3);assert.equal(settle.data.payments.length,1);
 const customerView=call({action:"view",token:customer.token}).data;const secondView=call({action:"view",token:second.token}).data;assert.equal(customerView.orders.length,1);assert.equal(customerView.orders[0].paid,12000);assert.equal(secondView.orders.length,1);assert.equal(secondView.orders[0].paid,0);
});

test("worker menu API writes to Sheets event log, owner can list, employee cannot change menu",()=>{
 const {tables,call,ownerCode,userCode}=setup();
 const owner=call({action:"login",code:ownerCode}),customer=call({action:"login",code:userCode});
 const inv=call({action:"invite",token:owner.token,args:{requestId:"invite_worker_1",role:"worker",name:"Worker"}});
 const worker=call({action:"login",code:inv.code});assert.equal(worker.data.user.role,"worker");
 const args={requestId:"add_menu_001",name:"Tea",category:"Drinks",price_paise:1500,active:true};
 const made=call({action:"menu",token:worker.token,args});assert.equal(made.ok,true);assert.equal(tables.Events.length,2);
 const item=made.data.menu.find(p=>p.name==="Tea");assert.ok(item);
 assert.ok(call({action:"view",token:owner.token}).data.menu.some(p=>p.id===item.id));
 assert.equal(call({action:"menu",token:customer.token,args:{...args,requestId:"deny_menu_001"}}).ok,false);
 assert.equal(call({action:"menu",token:worker.token,args:{...args,requestId:"edit_menu_001",id:item.id,active:false}}).ok,true);
 assert.ok(call({action:"view",token:worker.token}).data.menu.some(p=>p.id===item.id&&!p.active));
 assert.ok(!call({action:"view",token:customer.token}).data.menu.some(p=>p.id===item.id));
});
test("transaction month projection, cancellation, same names, recovery and retries",()=>{
 const {tables,call,ownerCode,userCode,globals:g,ss,props}=setup();
 const token=call({action:"login",code:ownerCode}).token,emp=call({action:"login",code:userCode}).token;
 let seq=0;
 const send=(action,args={})=>call({action,token,args:{requestId:"ledger_req_"+(++seq),...args}});
 const invite=send("invite",{role:"user",name:"Customer"});
 const other=invite.data.customers.at(-1).id;
 const worker=call({action:"login",code:send("invite",{role:"worker",name:"Worker"}).code}).token;
 for(const who of [emp,worker])assert.equal(call({action:"rebuildLedger",token:who}).ok,false);
 const item=customerId=>({customerId,items:[{id:"p1",qty:1}],method:"Pay later"});
 const batch=send("createBatch",{orders:[item("u"),item(other)]});
 assert.equal(batch.data.sync.pending,true);
 const first=batch.data.orders[0].id;
 send("createOrder",item("u"));
 send("payment",{orderId:first,method:"UPI",amount:4000,reference:"ABCD"});
 assert.equal(send("payment",{orderId:first,method:"UPI",amount:4000,reference:"abcd"}).ok,false);
 send("settleEmployee",{customerId:"u",method:"Cash",amount:20000});
 send("status",{orderId:batch.data.orders[1].id,status:"Cancelled"});
 assert.equal(tables.Events.length,6);
 tables.Events.slice(1).forEach((r,i)=>{
  r[1]=i<2?"2024-12-31T18:29:59Z":"2024-12-31T18:30:00Z";
  if(!i){const d=JSON.parse(r[9]);d.orders.forEach(o=>o.timestamp=r[1]);r[9]=JSON.stringify(d)}
 });
 const original=JSON.stringify(tables);
 const [ledger,summary,months,days]=JSON.parse(JSON.stringify(g.project_(g.load_(),"2025-02-01T00:00:00Z")));
 assert.equal(ledger.length,6);assert.equal(ledger[0][2],"11:59 PM");assert.equal(ledger[3][2],"12:00 AM");
 assert.deepEqual(summary.map(r=>r.slice(2,6)),[[2,24000,24000,0],[0,0,0,0]]);
 assert.deepEqual(months[1].slice(3,9),[24000,0,0,24000,0,0]);
 assert.deepEqual(days.map(r=>r.slice(5,11)),[[0,0,0,36000,36000,0],[20000,4000,0,0,0,1]]);
 assert.equal(send("rebuildLedger").ok,false);
 assert.equal(props.get("LEDGER_SYNC"),"pending|");
 assert.equal(JSON.stringify(tables),original);
 const tabs=new Map(),get=ss.getSheetByName;
 ss.getSheetByName=n=>tabs.get(n)||get(n);
 const chain=new Proxy({},{get:()=>()=>chain});
 g.SpreadsheetApp.newConditionalFormatRule=()=>chain;g.SpreadsheetApp.ProtectionType={SHEET:1};
 ss.insertSheet=n=>{
  const rows=[];
  const tab=new Proxy({rows,getLastRow:()=>rows.length,getLastColumn:()=>rows[0].length,getMaxRows:()=>1000,getProtections:()=>[],getFilter:()=>null,
   getRange:(i,j,h)=>new Proxy({getValues:()=>rows.slice(i-1,i-1+h),setValues:values=>rows.splice(i-1,h,...values)},{get:(o,k)=>o[k]||(()=>chain)})},{get:(o,k)=>o[k]||(()=>chain)});
  tabs.set(n,tab);return tab;
 };
 for(let i=0;i<2;i++){
  assert.equal(send("rebuildLedger").data.sync.pending,false);
  assert.equal(tabs.get("Employee Ledger").rows.length,7);
  assert.equal(tabs.get("Employee Ledger").rows[1][8],120);
  assert.equal(JSON.stringify(tables),original);
 }
});
test("overlapping billing cannot enter the lock and replay stays idempotent",()=>{
 const {call,ownerCode,ss,tables}=setup();
 const token=call({action:"login",code:ownerCode}).token;
 const request={token,action:"createOrder",args:{requestId:"overlap_001",customerId:"u",method:"Cash",items:[{id:"p1",qty:1}]}};
 const get=ss.getSheetByName;
 let overlap;
 ss.getSheetByName=name=>{
  const tab=get(name);
  if(name==="Events"){
   const append=tab.appendRow;
   tab.appendRow=row=>{overlap=call(request);append(row)};
  }
  return tab;
 };
 assert.equal(call(request).ok,true);
 assert.equal(overlap.ok,false);
 assert.equal(call(request).duplicate,true);
 assert.equal(tables.Events.length,2);
});
