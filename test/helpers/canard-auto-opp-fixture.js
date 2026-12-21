import {roadDirectionInputKey} from '../../src/road-directions.js';
import {prepareSnapshot} from '../../src/canard-snapshot.js';
import {normalizeCanardLayers} from '../../src/canard-adapter.js';
import {makeCanardLayers,review,retrievedAt} from './canard-fixture.js';

export async function makeAutoOppFixture({reciprocal=false}={}){
 const layers=makeCanardLayers();
 layers.OPP=[{...layers.OPP[0],lat:38,lon:-6,lok2PktSzerokosc:38,lok2PktDlugosc:-5.9},
  {...layers.OPP[0],id:2,lat:38,lon:-5.7,lok2PktSzerokosc:38,lok2PktDlugosc:-5.6}];
 if(reciprocal)Object.assign(layers.OPP[1],{lon:-5.89992,lok2PktDlugosc:-5.99992});
 const batch=normalizeCanardLayers(layers,{review,retrievedAt});
 const confirmed=batch.observations.find(o=>o.sourceId==='["OPP","1"]');
 const evidence={schemaVersion:1,status:'resolved',confidence:'medium',travelBearings:[90],excludedBearings:[],physicalAim:null,
  claims:[{raw:'East',destination:'East',excluded:false,status:'resolved',bearings:[90],reason:null,evidence:{method:'graph-route',wayIds:['way'],placeId:'city',snapMetres:0,routeMetres:8700,endpointOrientation:'forward',entryEndpointIndex:0,exitEndpointIndex:1,endpointBearings:[90,90]}}],
  source:{complete:true,url:'https://www.openstreetmap.org/',sha256:'a'.repeat(64),attribution:'OSM',licenceUrl:'https://opendatacommons.org/licenses/odbl/',dataTimestamp:retrievedAt}};
 const reverse=batch.observations.find(o=>o.sourceId==='["OPP","2"]');
 if(reciprocal){
  for(const o of [confirmed,reverse])o.originalProperties.canardDetail={raw:{urzadzenie:{lokalizacjaNrDrogi:'902'}}};
  reverse.originalProperties.canardRoadDirection={...evidence,status:'ambiguous',confidence:'none',travelBearings:[],inputKey:roadDirectionInputKey(reverse),
    claims:[{raw:'W kierunku Centrum',destination:'centrum',excluded:false,status:'ambiguous',bearings:[],
      reason:'PLACE_AMBIGUOUS',evidence:{method:null,wayIds:[],placeId:null,snapMetres:null}}]};
 }
 evidence.inputKey=roadDirectionInputKey(confirmed);
 confirmed.originalProperties.canardRoadDirection=evidence;
 const entry=await prepareSnapshot({batch,notices:review.notices,checkedAt:retrievedAt,review});
 const records=[
  {typeRaw:964,latitudeRaw:3800,longitudeRaw:-600,linkTo:1,rawBytes16To19:[80,45,0,1]},
  {typeRaw:9128,latitudeRaw:3800,longitudeRaw:-554},
  {typeRaw:964,latitudeRaw:3800,longitudeRaw:-542,linkTo:3,rawBytes16To19:[80,45,0,1]},
  {typeRaw:9128,latitudeRaw:3800,longitudeRaw:-536}
 ];
 if(reciprocal){
  [records[0].longitudeRaw,records[1].longitudeRaw,records[2].longitudeRaw,records[3].longitudeRaw]=[-600.006,-554.006,-553.994,-559.994];
  records[2].rawBytes16To19=[80,135,0,1];
 }
 return {entry,records,sourceId:confirmed.sourceId,reverseId:reverse.sourceId};
}
