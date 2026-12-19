import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {prepareSnapshot} from '../src/canard-snapshot.js';
import {normalizeCanardLayers} from '../src/canard-adapter.js';
import {writeDataset} from '../scripts/canard/files.js';
import {makeCanardLayers,review,retrievedAt} from './helpers/canard-fixture.js';

const next='2026-12-03T08:00:00.000Z';
const publication='https://www.gov.pl/web/gitd/na-a2-ruszyl-48-kilometrowy-odcinkowy-pomiar-predkosci';
const sourceId=n=>JSON.stringify(['OPP',String(n)]);
const run=(...args)=>spawnSync(process.execPath,['scripts/compare-opp-snapshots.mjs',...args],{encoding:'utf8'});
const save=async(dir,batch)=>writeDataset(dir,await prepareSnapshot({batch,notices:review.notices,checkedAt:batch.retrievedAt,review}));

test('CLI reports distinct snapshot changes, links only explicit status evidence and accepts a matching Mio audit',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'opp-changes-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const batch=normalizeCanardLayers(makeCanardLayers(),{review,retrievedAt});
 const section=batch.observations.find(o=>o.kind==='section');
 const make=(id)=>({...structuredClone(section),sourceId:sourceId(id)});
 const before=join(dir,'before'),after=join(dir,'after');
 await save(before,{...batch,observations:[make(1),make(2),make(4),make(5)]});
 const moved=make(2);moved.geometry.coordinates[1][0]+=.001;
 const reversed=make(4);reversed.geometry.coordinates.reverse();
 const unchanged=make(5);unchanged.originalProperties.canardDetail={retrievedAt:next,responseSha256:'a'.repeat(64)};
 await save(after,{...batch,retrievedAt:next,observations:[moved,make(3),reversed,unchanged]});
 const evidence=join(dir,'evidence.json'),mio=join(dir,'mio.json');
 await writeFile(evidence,JSON.stringify([
  {sourceId:sourceId(2),state:'active',publishedAt:'2026-12-02',url:publication,note:'Synthetic mapping: first section'},
  {sourceId:null,state:'announced',publishedAt:'2026-12-02',url:publication,note:'Second section not matched to a map ID'}
 ]));
 const manifest=JSON.parse(await readFile(join(after,'data/canard/manifest.json'),'utf8'));
 const audit={schema:'mivue-canard-mio-comparison',version:1,inputs:{canard:manifest,mio:{sha256:'b'.repeat(64)}},
  sections:[[2,'range-review'],[3,'canard-only'],[4,'ambiguous'],[5,'spatial-candidate']].map(([n,status])=>({sourceId:sourceId(n),status}))};
 await writeFile(mio,JSON.stringify(audit));
 const result=run(before,after,'--evidence',evidence,'--mio-report',mio);
 assert.equal(result.status,0,result.stderr);
 const out=JSON.parse(result.stdout);
 assert.deepEqual(out.summary,{before:4,after:4,added:1,missing:1,changed:2,unchanged:1});
 assert.deepEqual(out.changes.map(x=>[x.sourceId,x.change]),[[sourceId(1),'missing'],[sourceId(2),'changed'],[sourceId(3),'added'],[sourceId(4),'changed']]);
 assert.equal(out.changes[1].geometryChange,'endpoints-changed');
 assert.equal(out.changes[3].geometryChange,'endpoint-order-reversed');
 assert.equal(out.changes[0].mioStatus,null);
 assert.equal(out.changes[2].mioStatus,'canard-only');
 assert.equal(out.changes[1].evidence[0].state,'active');
 assert.equal(out.changes[1].after.mapStatus,'unknown');
 assert.equal(out.unlinkedEvidence[0].state,'announced');
 await writeFile(mio,JSON.stringify({...audit,inputs:{...audit.inputs,canard:{...manifest,sha256:'c'.repeat(64)}}}));
 const stale=run(before,after,'--mio-report',mio);
 assert.notEqual(stale.status,0);assert.equal(stale.stdout,'');assert.match(stale.stderr,/hash/i);
 const backwards=run(after,before);
 assert.notEqual(backwards.status,0);assert.equal(backwards.stdout,'');
 const repeat=run(after,after);
 assert.equal(repeat.status,0,repeat.stderr);assert.deepEqual(JSON.parse(repeat.stdout).changes,[]);
});
