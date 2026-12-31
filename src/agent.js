import { setTimeout as delay } from 'node:timers/promises';
import { createAgentManager } from './agent-manager.js';
import { validateScenario } from './scenario.js';
import { defineMission } from './mission.js';
import {validateAgentProgram} from './agent-program.js';
import {renderEyeFrame} from './eye-camera.js';

/** A small application facade. Planning and execution still belong to the reusable core/client. */
export function createMinecraftAgent({ name = 'Atlas', worldId, connection = {}, memoryDirectory, brainOptions = {}, recovery = false, cooperation = false, createClient, createBrain } = {}) {
  if (typeof worldId !== 'string' || !worldId.trim()) throw new Error("Show me the constant worldId to remember this world.");
  const manager = createAgentManager({ count: 1, names: [name], worldId, connection, memoryDirectory, brainOptions, recovery, cooperation, createClient, createBrain });
  let connecting, active, planning, closing, closed = false, generation=0;
  const entry = () => manager.entries.get(name);
  const ensureOpen = () => { if (closed) throw new Error("Agent closed. Create a new instance."); };
  const snapshot = () => manager.snapshot().agents[0];
  const connect = async () => {
    ensureOpen();
    if (!connecting) connecting = manager.execute(name, 'connect').finally(() => { connecting = null; });
    await connecting;
    ensureOpen();
    if (entry().client.state.status !== 'ready') throw new Error("Agent isn't ready: Check the connection and health.");
    return snapshot();
  };
  const cancel = reason => {
    generation++;
    planning?.abort(reason);
    brainOptions.advisor?.cancel?.(entry().client);
    active?.controller.abort(reason);
    entry().client.pending?.abort.abort(reason);
  };
  const pause = async () => {
    cancel(new Error("Scenario stopped by user."));
    if (active) await active.promise.catch(() => {});
    if (!closed) await manager.execute(name, 'pause');
  };
  const api = {
    name, worldId, manager, get client() { return entry().client; }, snapshot, connect, pause,
    see(options){ensureOpen();return renderEyeFrame(entry().client,options);},
    async planGoal(goal,{signal}={}){
      ensureOpen();
      const advisor=brainOptions.advisor;
      if(typeof advisor?.plan!=='function')throw new Error('Configure brainOptions.advisor with createGameAdvisor().');
      signal?.throwIfAborted();
      if(planning)throw new Error('A goal is already being planned.');
      const controller=new AbortController();
      const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      planning=controller;
      try{
        await connect();
        combined.throwIfAborted();
        const client=entry().client,dimension=client.state.dimension,session=client.connectionAbort;
        const plan=await advisor.plan(client,goal,{signal:combined});
        combined.throwIfAborted();
        if(client!==entry().client||client.state.status!=='ready'||client.state.dimension!==dimension||
           client.connectionAbort!==session||session?.signal.aborted)return null;
        return plan;
      }finally{
        if(planning===controller)planning=undefined;
      }
    },
    async runGoal(goal,options={}){
      if(active)throw new Error('Pause the current mission before starting a new goal.');
      const token=generation;
      const plan=await api.planGoal(goal,options);
      if(token!==generation)throw new Error('The goal was cancelled.');
      if(!plan)throw new Error('No locally validated mission was proposed.');
      return api.run(plan,options);
    },
    mission(steps,options) { return api.run(defineMission(steps),options); },
    get(item,count=1,options) { return api.mission([{get:item,count}],options); },
    craft(item,count=1,options) { return api.mission([{craft:item,count}],options); },
    goTo(position,{range=1,bridge=true,excavate=false,...options}={}) { return api.mission([{go:position,range,bridge,excavate}],options); },
    swimTo(position,options) { return api.mission([{swim:position}],options); },
    runProgram(program,options) { return api.run(program,{...options,program:true}); },
    async start(goal = 'wood') {
      ensureOpen();
      if (active||planning) throw new Error("First stop the script.");
      if (!['wood', 'stone_tools', 'iron_pickaxe', 'diamond_set'].includes(goal)) throw new Error("Unknown Goal of Survival.");
      await connect();
      await manager.execute(name, 'goal', { target: goal });
      await manager.execute(name, 'start');
      return snapshot();
    },
    run(input, { timeoutMs = 300000, signal,program=false } = {}) {
      ensureOpen();
      if (active||planning) throw new Error("One agent does one script. Wait till you're finished or call pause().");
      const scenario = program?validateAgentProgram(input,{skills:entry().client.describe().skills}):validateScenario(input);
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 1800000) throw new Error("timeoutMs: from 1000 to 1800000 ms.");
      signal?.throwIfAborted();
      const controller = new AbortController(), run = { controller, promise: null };
      active = run;
      const abort = () => controller.abort(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => {
        const reason=entry().queue?.snapshot().find(t=>t.status!=='completed')?.reason;
        controller.abort(new Error("The scenario time has expired."+(reason?" Final phase: "+reason:'')));
      }, timeoutMs);
      // Closing an unfinished handshake also interrupts connect(), not just skill execution.
      const interrupt = () => {
        entry().client.pending?.abort.abort(controller.signal.reason);
        if (entry().client.state.status === 'connecting') void entry().client.close().catch(() => {});
      };
      controller.signal.addEventListener('abort', interrupt, { once: true });
      run.promise = (async () => {
        try {
          await connect(); controller.signal.throwIfAborted();
          await manager.execute(name, 'tasks', { tasks: [program?{id:'program',title:scenario.name,type:'program',program:scenario}:{ id: 'scenario', title: scenario.name, type: 'scenario', scenario }] });
          controller.signal.throwIfAborted();
          await manager.execute(name, 'start');
          while (true) {
            controller.signal.throwIfAborted();
            const e = entry(), recovery = manager.snapshot().agents[0].recovery;
            if(recovery?.phase==='recovering'){await delay(100,undefined,{signal:controller.signal});continue;}
            if(recovery?.phase==='blocked')throw new Error(recovery.reason+' '+recovery.error);
            const state = e.queue?.snapshot() || e.taskState;
            if (e.client.state.status !== 'ready' || e.client.state.health != null && e.client.state.health <= 0) throw new Error("Agent died or disconnected. The scenario is incomplete.");
            if (state.length && state.every(t => t.status === 'completed')) break;
            const failed = state.find(t => t.status === 'failed');
            if (failed) throw new Error(failed.reason || "The script ended with a mistake.");
            await delay(100, undefined, { signal: controller.signal });
          }
        } catch (error) {
          controller.signal.throwIfAborted(); throw error;
        } finally {
          clearTimeout(timer); signal?.removeEventListener('abort', abort);
          controller.signal.removeEventListener('abort', interrupt);
          try { await manager.execute(name, 'pause'); } finally { if (active === run) active = null; }
        }
        return snapshot();
      })();
      return run.promise;
    },
    async respawn() { ensureOpen(); await pause(); await manager.execute(name, 'respawn'); return snapshot(); },
    close() {
      if (!closing) {
        closed = true; cancel(new Error("Agent closes."));
        if (entry().client.state.status === 'connecting') void entry().client.close().catch(() => {});
        closing = (async () => { await active?.promise.catch(() => {}); await connecting?.catch(() => {}); await manager.close(); })();
      }
      return closing;
    }
  };
  return api;
}
