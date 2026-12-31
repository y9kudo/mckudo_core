import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createGameAdvisor,createMinecraftAgent,createMinecraftBrain,createSurvivalReactor} from '../overmindmc.js';
import {OMConnect} from '../omconnect/index.js';

function fixture(){
  const client=new OMConnect({username:'PrivateName'});
  Object.assign(client.state,{position:{x:3426.5,y:64,z:-1389.5},status:'ready',health:20,food:20,dimension:'minecraft:overworld',session:'private-test'});
  client.world.blockAt=p=>p.y<64?{name:'stone',boundingBox:'block'}:{name:'air',shapes:[]};
  return client;
}
const proposal=JSON.stringify({steps:[{get:'minecraft:stone_pickaxe',count:1},{offset:{x:1,y:0,z:-2}}]});

test('a new session gives incoming terrain a bounded chance to fill the first camera image',async()=>{
  const c=fixture(),loaded=c.world.blockAt;
  c.world.blockAt=()=>null;
  let unknown;
  const a=createGameAdvisor({vision:'eyes',request:async({prompt})=>{
    unknown=JSON.parse(prompt).observation.view.unknown;
    return proposal;
  }});
  const pending=a.plan(c,'Prepare a pickaxe');
  assert.equal(unknown,undefined);
  c.world.blockAt=loaded;
  assert.ok(await pending);
  assert.equal(unknown,0);
});

test('a world switch during an image capture cannot send the old scene',async()=>{
  const c=fixture();
  let sends=0;
  const a=createGameAdvisor({vision:async()=>{
    c.state.dimension='minecraft:the_nether';
    return {mediaType:'image/png',data:Buffer.alloc(32)};
  },request:async()=>{sends++;return proposal;}});
  assert.equal(await a.plan(c,'Prepare a pickaxe'),null);
  assert.equal(sends,0);
});

for(const provider of ['openai','anthropic','local'])test(provider+' compiles a mission with an optional PNG and an allowlisted observation',async()=>{
  const c=fixture();
  const fetch=async(url,options)=>{
    assert.ok(String(url).endsWith(provider==='openai'?'/responses':provider==='anthropic'?'/messages':'/chat/completions'));
    assert.equal(options.redirect,'error');
    const body=JSON.parse(options.body);
    assert.doesNotMatch(options.body,/PrivateName|3426\.5|private-test|no-credentials/);
    if(provider==='openai'){
      assert.equal(body.store,false);
      assert.equal(body.input[0].content[1].type,'input_image');
      assert.match(body.input[0].content[1].image_url,/^data:image\/png;base64,iVBOR/);
    }else if(provider==='anthropic'){
      assert.equal(body.messages[0].content[0].source.media_type,'image/png');
      assert.equal(options.headers['anthropic-version'],'2023-06-01');
    }else assert.equal(body.messages[1].content[1].type,'image_url');
    return {ok:true,text:async()=>JSON.stringify(provider==='openai'?{output:[{content:[{type:'output_text',text:proposal}]}]}:
      provider==='anthropic'?{content:[{type:'text',text:proposal}]}:{choices:[{message:{content:proposal}}]})};
  };
  const advisor=createGameAdvisor({provider,model:'test',apiKey:'no-credentials',fetch,vision:'eyes'});
  const plan=await advisor.plan(c,'Make a stone pickaxe and step away.');
  assert.deepEqual(plan.steps[0].targets,{'minecraft:stone_pickaxe':1});
  assert.deepEqual(plan.steps[1].position,{x:3427,y:64,z:-1392});
  assert.equal(plan.steps[1].bridge,false);
  assert.equal(plan.steps[1].excavate,false);
  assert.equal(advisor.snapshot().accepted,1);
  assert.doesNotMatch(JSON.stringify(advisor),/no-credentials/);
});

test('ambiguous steps, unobserved destinations, unknown items and commands never reach the executor',async()=>{
  const c=fixture();
  const invalid=[
    {get:'minecraft:unobtainium',count:1},{get:'minecraft:dirt',count:128},{offset:{x:0,y:2,z:0}},
    {offset:{x:38,y:0,z:0}},{offset:{x:1,y:0,z:0},excavate:true},{skill:'chat',args:{message:'test'}}
  ];
  const advisor=createGameAdvisor({request:async()=>JSON.stringify({steps:[invalid.shift()]})});
  while(invalid.length)assert.equal(await advisor.plan(c,'test'),null);
  assert.equal(advisor.snapshot().failures,6);
  assert.equal(c.metrics.actions,0);
});

test('background ranking never blocks, cannot introduce a target, and expires with the alternatives',async()=>{
  const client=fixture(),tasks=[['minecraft:dirt',3],['minecraft:oak_log',1]];
  let resolve;
  const advisor=createGameAdvisor({request:({image})=>{assert.equal(image,undefined);return new Promise(r=>{resolve=r;});},maxCalls:1});
  const o={inventory:{},self:{...client.state}};
  assert.deepEqual(advisor.prioritize(client,o,tasks),tasks);
  assert.equal(advisor.snapshot().busy,true);
  assert.deepEqual(advisor.prioritize(client,o,tasks),tasks);
  resolve('{"index":1}');
  await nextTurn();
  assert.deepEqual(advisor.prioritize(client,o,tasks),[tasks[1],tasks[0]]);
  const other=[tasks[0],['minecraft:furnace',1]];
  assert.deepEqual(advisor.prioritize(client,o,other),other);
  client.state.health=4;
  assert.deepEqual(advisor.prioritize(client,o,tasks),tasks);
  assert.equal(advisor.snapshot().calls,1);
  assert.equal(await advisor.plan(client,'test'),null);
});

test('time limits, cancellation and dimension changes discard advice',async()=>{
  const c=fixture();
  const a=createGameAdvisor({request:()=>new Promise(()=>{}),timeoutMs:30});
  assert.equal(await a.plan(c,'test'),null);
  const controller=new AbortController();
  const plan=a.plan(c,'test',{signal:controller.signal});
  controller.abort(new Error('cancelled'));
  await assert.rejects(plan,/cancelled/);
  const b=createGameAdvisor({request:async()=>{c.state.dimension='minecraft:the_nether';return proposal;}});
  assert.equal(await b.plan(c,'test'),null);
  assert.equal(a.snapshot().busy,false);
});

test('a supplied frame source only runs during an explicit request',async()=>{
  const c=fixture();let invoked=0;
  const a=createGameAdvisor({vision:async()=>{invoked++;return {mediaType:'image/jpeg',data:Buffer.alloc(32)};},
    request:async({image})=>{assert.equal(image.mediaType,'image/jpeg');return proposal;}});
  assert.equal(invoked,0);
  assert.ok(await a.plan(c,'test'));
  assert.equal(invoked,1);
});

test('the public agent can preview a plan and see its surroundings without executing it',async()=>{
  const c=fixture();
  c.connect=async()=>{c.state.status='ready';return c;};
  const advisor=createGameAdvisor({request:async()=>proposal});
  const agent=createMinecraftAgent({name:'PrivateName',worldId:'lab',brainOptions:{advisor},createClient:()=>c});
  try{
    assert.equal((await agent.planGoal('Prepare a pickaxe')).steps.length,2);
    assert.equal(agent.see().status,'ready');
    assert.equal(c.metrics.actions,0);
    const brain=createMinecraftBrain({client:c,worldId:'lab',advisor,storage:false,survival:false});
    assert.equal(brain.advisor,advisor);
    assert.equal(c.gameAdvisor,advisor);
    const gather=createSurvivalReactor({client:c,targets:{iron_pickaxe:1,iron_sword:1}});
    assert.equal(typeof gather.react,'function');
    await brain.stop();
    assert.equal(c.gameAdvisor,undefined);
  }finally{await agent.close();}
});

test('pausing cancels a pending model goal before a mission can be dispatched',async()=>{
  const c=fixture();
  c.connect=async()=>{c.state.status='ready';return c;};
  const waiting=Promise.withResolvers();
  const advisor=createGameAdvisor({request:({signal})=>{
    waiting.resolve(signal);
    return new Promise(()=>{});
  }});
  const agent=createMinecraftAgent({name:'PrivateName',worldId:'lab',brainOptions:{advisor},createClient:()=>c});
  try{
    const running=agent.runGoal('Prepare a pickaxe');
    const signal=await waiting.promise;
    const stopped=assert.rejects(running,/stopped|cancelled/);
    await agent.pause();
    await stopped;
    assert.equal(signal.aborted,true);
    assert.equal(c.metrics.actions,0);
    assert.equal(advisor.snapshot().busy,false);
  }finally{await agent.close();}
});

test('a reply from an earlier session cannot start a new mission',async()=>{
  const c=fixture();
  const advisor=createGameAdvisor({request:async()=>{
    c.connectionAbort=new AbortController();
    return proposal;
  }});
  assert.equal(await advisor.plan(c,'Explore'),null);
});
