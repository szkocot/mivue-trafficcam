import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerSession} from '../web/worker-session.js';
import {CANARD_NAMESPACE} from '../src/canard-snapshot.js';
import {makeAutoOppFixture} from './helpers/canard-auto-opp-fixture.js';
import {makeFixture} from './helpers/fixture.js';

test('hosted CANARD import binds only direction-confirmed OPP pairs, atomically',async()=>{
 const {entry,records,sourceId}=await makeAutoOppFixture();
 const worker=createWorkerSession();let requestId=0;
 const send=async(kind,payload={})=>{
  const result=await worker.handle({kind,payload,sessionId:'test',requestId:++requestId});
  assert.equal(result.ok,true,JSON.stringify(result.error));return result.result;
 };
 await send('open-bin',{bytes:makeFixture(records).bytes});
 const importAt=(revision)=>send('import-canard',{...entry,expectedRevision:revision,enableSync:true});
 const {snapshot,summary}=await importAt(0);
 assert.equal(snapshot.revision,1);
 assert.deepEqual(snapshot.references.filter(r=>r.kind==='section').map(r=>[r.sourceId,r.encoded]),[['["OPP","1"]',true],['["OPP","2"]',false]]);
 assert.equal(summary.autoMerged,1);
 assert.deepEqual(snapshot.view.records.map(r=>r.sourceObservations.length),[1,1,0,0]);
 assert.equal((await importAt(1)).snapshot.revision,1);
 assert.equal((await send('undo')).references.length,0);
 assert.equal((await send('redo')).projectJson,snapshot.projectJson);
 const unbound=await send('merge-imports',{expectedRevision:3,resolutions:[{namespace:CANARD_NAMESPACE,sourceId,action:'reference'}]});
 const reopened=(await importAt(unbound.revision)).snapshot;
 assert.ok(reopened.references.every(r=>!r.encoded));
});

test('hosted CANARD import binds both separated carriageways, even if the verified side was already bound',async()=>{
 const {entry,records,sourceId,reverseId}=await makeAutoOppFixture({reciprocal:true});
 const worker=createWorkerSession();let requestId=0;
 const send=async(kind,payload={})=>{
  const result=await worker.handle({kind,payload,sessionId:'test',requestId:++requestId});
  assert.equal(result.ok,true,JSON.stringify(result.error));return result.result;
 };
 await send('open-bin',{bytes:makeFixture(records).bytes});
 const importAt=(revision)=>send('import-canard',{...entry,expectedRevision:revision,enableSync:true});
 const {snapshot,summary}=await importAt(0);
 assert.equal(snapshot.revision,1);
 assert.equal(summary.autoMerged,2);
 assert.deepEqual(snapshot.view.records.map(r=>r.sourceObservations[0]?.sourceId),[sourceId,sourceId,reverseId,reverseId]);
 assert.equal((await importAt(1)).snapshot.revision,1);
 const legacy=JSON.parse(snapshot.projectJson);
 legacy.ingestion.bindings=legacy.ingestion.bindings.filter(b=>b.sourceId!==reverseId);
 const restored=await send('open-project',{text:JSON.stringify(legacy)});
 assert.equal(restored.references.find(r=>r.sourceId===reverseId).encoded,false);
 assert.equal((await importAt(0)).snapshot.references.find(r=>r.sourceId===reverseId).encoded,true);
 const unbound=await send('merge-imports',{expectedRevision:1,resolutions:[{namespace:CANARD_NAMESPACE,sourceId:reverseId,action:'reference'}]});
 assert.equal((await importAt(unbound.revision)).snapshot.references.find(r=>r.sourceId===reverseId).encoded,false);
});
