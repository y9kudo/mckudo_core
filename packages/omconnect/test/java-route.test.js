import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {
  createOMConnect, createVersionAPI, listVersionSupport, versionSupport, resolveJavaRoute,
  JAVA_RELEASES, JAVA_RELEASE_PROTOCOLS, NATIVE_VERSIONS, viaProxyArgs
} from '../index.js';

test('every stable Java release in the supported range has an explicit gameplay route',()=>{
  const rows=listVersionSupport();
  assert.equal(JAVA_RELEASES.length,42);
  assert.deepEqual(NATIVE_VERSIONS,['1.21','1.21.1']);
  assert.equal(new Set(rows.map(row=>row.version)).size,rows.length);
  for(const version of JAVA_RELEASES){
    const summary=rows.find(row=>row.version===version);
    assert.ok(summary?.viaProxy,version);
    const c=createOMConnect({version,port:25565,...(!summary.native&&{viaProxy:{port:25568}})});
    assert.equal(c.options.version,version);
    assert.equal(c.describe().minecraftVersion,version);
    assert.equal(c.route.mode,summary.native?'direct':'viaproxy');
    assert.equal(c.dataLoaded,false);
    assert.ok(Object.isFrozen(c.route));
  }
  assert.equal(versionSupport('26.4.1').protocol,779);
  assert.equal(versionSupport('26.4.1').transport,false);
  assert.equal(versionSupport('1.16').native,false);
  assert.equal(versionSupport('1.15.2').viaProxy,false);
  assert.throws(()=>createOMConnect({version:'1.16'}),/no action profile/);
});

test('wire-compatible patches use a matching codec instead of the registry minor fallback',()=>{
  for(const version of ['1.19.1','1.20.3','1.21.2','1.21.7','1.21.10','26.1.2']){
    const api=createVersionAPI(version);
    assert.equal(api.loadRegistry().version.version,JAVA_RELEASE_PROTOCOLS[version],version);
    assert.equal(api.version,version);
  }
});

test('the proxy is opt-in, loopback only, with a distinct backend and no authentication changes',()=>{
  const args={host:'localhost',port:25565,version:'1.16',viaProxy:{port:25568}};
  assert.deepEqual(viaProxyArgs(args),['cli','--bind-address','127.0.0.1:25568','--backend-address','localhost:25565']);
  for(const change of [
    {viaProxy:true},{viaProxy:null},{viaProxy:{}},{viaProxy:{port:65536}},{viaProxy:{port:25565}},
    {viaProxy:{host:'example.org',port:25568}},{version:'1.16-pre1'},{version:'constructor'},
    {auth:'microsoft'},{realms:{realmId:1}},{port:-1},{host:'bad host'},{host:'-oops'}
  ]) assert.throws(()=>resolveJavaRoute({...args,...change}));
  assert.throws(()=>viaProxyArgs({version:'1.21.1'}));
  assert.throws(()=>createOMConnect(args,{versionProfile:{}}),/either/);
});

test('a translated 1.16 world receives the correct 256-block height on login and respawn',async()=>{
  const wire=new EventEmitter();
  wire.end=()=>{};
  const c=createOMConnect({host:'localhost',version:'1.16',viaProxy:{port:41771}},{
    createProtocolClient(o){
      assert.equal(o.host,'127.0.0.1');
      assert.equal(o.port,41771);
      assert.equal(o.version,'1.21.1');
      return wire;
    }
  });
  const connecting=c.connect();
  try {
    const worldState={name:'minecraft:overworld',gamemode:0};
    wire.emit('login',{entityId:1,worldState});
    assert.equal(c.world.height,256);
    assert.equal(c.world.minY,0);
    wire.emit('respawn',{worldState});
    assert.equal(c.world.height,256);
    wire.emit('registry_data',{id:'minecraft:dimension_type',entries:[{key:worldState.name,value:{value:{height:{value:320},min_y:{value:-32}}}}]});
    wire.emit('respawn',{worldState});
    assert.equal(c.world.height,320);
    assert.equal(c.world.minY,-32);
  }finally{
    await c.close();
    await assert.rejects(connecting);
  }
});
