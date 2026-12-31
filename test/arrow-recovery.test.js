import test from 'node:test';
import assert from 'node:assert/strict';
import {createArrowRecovery} from '../src/arrow-recovery.js';

const air={name:'air',boundingBox:'empty',shapes:[]},base={name:'end_stone',boundingBox:'block'};
const o={self:{health:20,onGround:true,position:{x:.5,y:64,z:.5}},inventory:{'minecraft:bow':1},entities:[]};
function trial({ownerId=2,threat,ground=true,move=false}={}){
  let time=0;
  const arrow={name:'arrow',id:'25',ownerId,position:{x:5.5,y:64,z:.5}};
  const client={state:{entityId:2},world:{blockAt:p=>ground&&p.y<64?base:air},entities:new Map([[25,arrow]])};
  const policy=createArrowRecovery({client,clock:()=>time});
  policy.observe();
  assert.equal(policy.recover(o),null);
  time=1500;
  if(move)arrow.position.z++;
  policy.observe();
  return policy.recover({...o,entities:threat?[{name:'area_effect_cloud',position:arrow.position}]:[]});
}
test('recover only a stationary owned arrow on confirmed dry ground outside breath clouds',()=>{
  assert.equal(trial().action.skill,'navigate');
  for(const option of [{ownerId:3},{ground:false},{move:true},{threat:true}])assert.equal(trial(option),null);
});
