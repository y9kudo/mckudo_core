import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAgentManager} from '../overmindmc.js';

test('movement style is independent of idle gaze and persists across manager restarts',async()=>{
  const memoryDirectory=await mkdtemp(join(tmpdir(),'om-movement-'));
  const open=()=>createAgentManager({count:1,names:['Atlas'],worldId:'settings',memoryDirectory});
  const oldSettings={humanizeMode:false,viewDistance:12};
  let manager=open();
  try {
    assert.equal(manager.snapshot().agents[0].settings.movementStyle,'natural');
    await manager.execute('Atlas','settings',{...oldSettings,movementStyle:'classic'});
    await manager.close();
    manager=open();
    await manager.execute('Atlas','settings',{...oldSettings,humanizeMode:true});
    const client=manager.entries.get('Atlas').client;
    assert.equal(client.options.movementStyle,'classic');
    assert.equal(client.options.humanizeMode,true);
    await assert.rejects(manager.execute('Atlas','settings',{...oldSettings,movementStyle:'invalid'}),/movementStyle/);
    assert.equal(client.options.movementStyle,'classic');
    await manager.execute('Atlas','settings',{...oldSettings,movementStyle:'natural'});
    assert.equal(client.options.movementStyle,'natural');
  } finally {await manager.close();await rm(memoryDirectory,{recursive:true,force:true});}
});
