const assert=require("assert");
const S=require("../sync.js"), St=require("../storage.js");
function server(){const recs={};let settings=null,seq=0;const log={};
 return {recs,provider:{
  pull:async(c)=>({records:Object.values(recs),settings,cursor:String(++seq)}),
  push:async({records,settings:s})=>{records.forEach(r=>{recs[r.id]=S.newerOf(recs[r.id],r)});if(s&&(!settings||s.updatedAt>settings.updatedAt))settings=s;}}}}
(async()=>{
 const srv=server(), A=St.createMemoryStore(), B=St.createMemoryStore();
 const ea=S.createEngine({store:A,provider:srv.provider}), eb=S.createEngine({store:B,provider:srv.provider});
 await A.putItems([{id:"a1",type:"out",date:"2026-01-01",cat:"식비",amt:100,updatedAt:10}],{dirty:true});
 await ea.sync(); await eb.sync();
 assert.strictEqual((await B.getAllRecords()).length,1,"propagate");
 assert.strictEqual((await A.getDirty()).length,0,"dirty cleared");
 // delete vs older edit
 await A.putItems([{id:"a1",deleted:true,updatedAt:30}],{dirty:true});
 await B.putItems([{id:"a1",type:"out",date:"2026-01-01",cat:"식비",amt:200,updatedAt:20}],{dirty:true});
 await ea.sync(); await eb.sync(); await ea.sync();
 assert.strictEqual((await B.getAllRecords())[0].deleted,true,"delete wins when newer");
 // concurrent LWW
 await A.putItems([{id:"c",type:"in",date:"2026-01-02",cat:"x",amt:1,updatedAt:50}],{dirty:true});
 await B.putItems([{id:"c",type:"in",date:"2026-01-02",cat:"x",amt:2,updatedAt:60}],{dirty:true});
 await ea.sync(); await eb.sync(); await ea.sync();
 assert.strictEqual((await A.getAllRecords()).find(r=>r.id==="c").amt,2,"LWW");
 // settings
 await A.putSettings({in:["a"],out:["b"],updatedAt:70},{dirty:true}); await ea.sync(); await eb.sync();
 assert.strictEqual((await B.getSettings()).updatedAt,70,"settings");
 const before=Object.keys(srv.recs).length; await ea.sync(); assert.strictEqual(Object.keys(srv.recs).length,before);
 console.log("sync tests ok");
})().catch(e=>{console.error(e);process.exit(1)});
