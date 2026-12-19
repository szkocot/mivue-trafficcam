#!/usr/bin/env node
import {lstat,readFile} from 'node:fs/promises';
import {isDeepStrictEqual as equal,parseArgs} from 'node:util';
import {readDataset} from './canard/files.js';
import {validateSnapshot,canonical} from '../src/canard-snapshot.js';

const usage='Usage: node scripts/compare-opp-snapshots.mjs <older-data-dir> <newer-data-dir> [--evidence <json>] [--mio-report <comparison.json>]';
const states=new Set(['announced','active','inactive']);
const matchStates=new Set(['spatial-candidate','ambiguous','range-review','canard-only']);
const officialHosts=new Set(['gov.pl','www.gov.pl','canard.gitd.gov.pl','www.canard.gitd.gov.pl']);
const ensure=(ok,message)=>{if(!ok)throw new Error(message);};

async function load(path){
 const data=await readDataset(path);
 ensure(data.manifest.state==='active','Both CANARD datasets must be active');
 const snapshot=await validateSnapshot(data.bytes,data.manifest);
 const sections=new Map(snapshot.batch.observations.filter(o=>o.kind==='section').map(o=>[o.sourceId,o]));
 for(const o of sections.values())ensure(o.geometry.type==='LineString'&&o.geometry.coordinates.length===2,'OPP must have exactly two endpoints');
 return {manifest:data.manifest,notices:snapshot.notices,sections};
}

async function readJson(path,max){
 const stat=await lstat(path);
 ensure(stat.isFile()&&stat.size<=max,'Invalid or oversized JSON input');
 const bytes=await readFile(path);
 ensure(bytes.length<=max,'Oversized JSON input');
 return JSON.parse(bytes.toString('utf8'));
}

function evidenceRows(rows,before,after){
 ensure(Array.isArray(rows)&&rows.length<=10000,'Expected an evidence array');
 const seen=new Set(),linked=new Map(),unlinked=[];
 const keys=['note','publishedAt','sourceId','state','url'];
 for(const row of rows){
  ensure(row&&equal(Object.keys(row).sort(),keys)&&states.has(row.state),'Invalid evidence row');
  ensure(typeof row.note==='string'&&row.note.trim().length>0&&row.note.length<=1024,'Invalid evidence note');
  ensure(typeof row.publishedAt==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.publishedAt),'Invalid evidence date');
  const date=new Date(row.publishedAt);
  ensure(Number.isFinite(+date)&&date.toISOString().slice(0,10)===row.publishedAt,'Invalid evidence date');
  ensure(typeof row.url==='string'&&row.url.length<=2048,'Invalid evidence URL');
  const url=new URL(row.url);
  ensure(url.protocol==='https:'&&officialHosts.has(url.hostname)&&!url.username&&!url.password&&!url.port,'Evidence URL must be an official HTTPS GITD/CANARD publication');
  ensure(row.sourceId===null||before.sections.has(row.sourceId)||after.sections.has(row.sourceId),'Evidence source ID not found; leave it unlinked until reviewed');
  const key=canonical(row);
  ensure(!seen.has(key),'Duplicate evidence row');
  seen.add(key);
  if(row.sourceId===null)unlinked.push(row);
  else{
   if(!linked.has(row.sourceId))linked.set(row.sourceId,[]);
   linked.get(row.sourceId).push(row);
  }
 }
 const sort=(a,b)=>a.publishedAt.localeCompare(b.publishedAt)||canonical(a).localeCompare(canonical(b));
 for(const rows of linked.values())rows.sort(sort);
 return {linked,unlinked:unlinked.sort(sort)};
}

function mioRows(audit,after){
 const matches=new Map();
 if(!audit)return matches;
 ensure(audit.schema==='mivue-canard-mio-comparison'&&audit.version===1&&audit.inputs?.canard?.sha256===after.manifest.sha256,'Mio report must reference the newer CANARD snapshot hash');
 ensure(typeof audit.inputs?.mio?.sha256==='string'&&/^[a-f0-9]{64}$/.test(audit.inputs.mio.sha256),'Missing Mio input hash');
 ensure(Array.isArray(audit.sections)&&audit.sections.length===after.sections.size,'Mio report must cover every newer OPP');
 for(const row of audit.sections){
  ensure(after.sections.has(row?.sourceId)&&matchStates.has(row.status)&&!matches.has(row.sourceId),'Invalid or duplicate Mio comparison row');
  matches.set(row.sourceId,row.status);
 }
 return matches;
}

function view(o){
 if(!o)return null;
 const properties=o.originalProperties,raw=properties.canardDetail?.raw;
 const {lon,lat,lok2PktDlugosc,lok2PktSzerokosc,canardDetail,roadDirection,...mapProperties}=properties;
 const limitConditions=Array.isArray(raw?.limity)?raw.limity.map(canonical).sort():[];
 return {endpoints:o.geometry.coordinates,mapStatus:o.status,name:o.name,speedKmh:o.speedKmh,
  limitConditions:limitConditions.map(x=>JSON.parse(x)),mapProperties};
}

function report(before,after,evidence,audit){
 ensure(Date.parse(before.manifest.retrievedAt)<=Date.parse(after.manifest.retrievedAt),'Expected older snapshot first');
 const {linked,unlinked}=evidenceRows(evidence,before,after),matches=mioRows(audit,after);
 const ids=[...new Set([...before.sections.keys(),...after.sections.keys()])].sort();
 const summary={before:before.sections.size,after:after.sections.size,added:0,missing:0,changed:0,unchanged:0};
 const changes=[];
 for(const sourceId of ids){
  const a=view(before.sections.get(sourceId)),b=view(after.sections.get(sourceId));
  const fields=a&&b?Object.keys(a).filter(k=>!equal(a[k],b[k])):[];
  const change=!a?'added':!b?'missing':fields.length?'changed':'unchanged';
  summary[change]++;
  if(change==='unchanged')continue;
  const geometryChange=fields.includes('endpoints')?(equal(a.endpoints,[...b.endpoints].reverse())?'endpoint-order-reversed':'endpoints-changed'):null;
  changes.push({sourceId,change,geometryChange,fields,before:a,after:b,evidence:linked.get(sourceId)??[],mioStatus:matches.get(sourceId)??null});
 }
 return {schema:'mivue-canard-opp-changes',version:1,
  interpretation:'Changes describe map snapshots, not operational status. Missing does not mean inactive. Endpoints are not a road route. Publication evidence is manually supplied; a Mio spatial match is not proof of identity.',
  inputs:{before:before.manifest,after:after.manifest,mioSha256:audit?.inputs.mio.sha256??null},
  sourceNotices:[before.notices,after.notices],summary,changes,
  linkedEvidence:[...linked.values()].flat(),unlinkedEvidence:unlinked,
  mioReview:audit?[...matches].filter(([,status])=>status!=='spatial-candidate').map(([sourceId,status])=>({sourceId,status})):null};
}

try{
 const {positionals,values}=parseArgs({allowPositionals:true,options:{help:{type:'boolean',short:'h'},evidence:{type:'string'},'mio-report':{type:'string'}}});
 if(values.help)console.log(usage);
 else{
  ensure(positionals.length===2,usage);
  const [before,after,evidence,audit]=await Promise.all([
   load(positionals[0]),load(positionals[1]),
   values.evidence?readJson(values.evidence,2*1024*1024):[],
   values['mio-report']?readJson(values['mio-report'],80*1024*1024):null
  ]);
  if(values['mio-report'])ensure(audit!==null,'Invalid Mio report');
  process.stdout.write(JSON.stringify(report(before,after,evidence,audit),null,2)+'\n');
 }
}catch(error){
 process.stderr.write(`OPP_COMPARISON_FAILED: ${error.message}\n`);
 process.exitCode=1;
}
