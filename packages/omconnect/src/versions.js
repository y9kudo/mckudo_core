import minecraftData from 'minecraft-data';
import protocol from 'minecraft-protocol';
import {JAVA_RELEASES, JAVA_RELEASE_PROTOCOLS} from './java-route.js';

export const NATIVE_VERSIONS=Object.freeze(['1.21','1.21.1']);
export const OFFICIAL_VERSION_MANIFEST='https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
export function schemaVersion(version) {
  // minecraft-data can silently fall back to the wrong *minor* schema for missing patches.
  const id=JAVA_RELEASE_PROTOCOLS[version];
  if(!Number.isInteger(id))return version;
  return protocol.supportedVersions.find(v=>JAVA_RELEASE_PROTOCOLS[v]===id && v===version)
    ?? protocol.supportedVersions.find(v=>JAVA_RELEASE_PROTOCOLS[v]===id) ?? version;
}
// Only releases with two completed server trials appear in this snapshot.
function verifiedRoute(version){
  if(NATIVE_VERSIONS.includes(version))return 'direct';
  return JAVA_RELEASES.includes(version)?'viaproxy':null;
}
export function versionSupport(version){
  let data=null;
  try{data=minecraftData(schemaVersion(version));}catch{/* Historical IDs can be ambiguous to the installed catalog. */}
  const record=minecraftData.versions.pc.find(v=>v.minecraftVersion===version)||data?.version;
  const viaProxy=JAVA_RELEASES.includes(version), wire=viaProxy?JAVA_RELEASE_PROTOCOLS[version]:record?.version??null;
  const transport=Boolean(data?.protocol&&data.version?.version===wire&&(protocol.supportedVersions.includes(version)||protocol.supportedVersions.some(v=>minecraftData.versions.pc.find(r=>r.minecraftVersion===v)?.version===wire)));
  return {version,known:viaProxy||Boolean(record),protocol:wire,catalog:Boolean(data?.itemsArray&&data?.blocksArray&&data?.recipes),transport,native:NATIVE_VERSIONS.includes(version),liveTested:NATIVE_VERSIONS.includes(version),verifiedRoute:verifiedRoute(version),viaProxy};
}
export function listVersionSupport(){
  const codecs=new Set(protocol.supportedVersions.map(v=>JAVA_RELEASE_PROTOCOLS[v]).filter(Number.isInteger));
  return [...new Set([...JAVA_RELEASES].reverse().concat(protocol.supportedVersions))].map(version=>({
    version,native:NATIVE_VERSIONS.includes(version),liveTested:NATIVE_VERSIONS.includes(version),verifiedRoute:verifiedRoute(version),viaProxy:JAVA_RELEASES.includes(version),
    transport:protocol.supportedVersions.includes(version)||codecs.has(JAVA_RELEASE_PROTOCOLS[version])
  }));
}

/** Discover official Java release IDs without claiming that their gameplay actions work. */
async function readOfficialManifest(fetchImpl){
  if(typeof fetchImpl!=='function')throw new TypeError('fetchImpl must be a function.');
  const response=await fetchImpl(OFFICIAL_VERSION_MANIFEST);
  if(!response?.ok)throw new Error(`Official version manifest unavailable: ${response?.status??'no response'}`);
  const manifest=await response.json();
  if(!Array.isArray(manifest?.versions))throw new Error('Official version manifest has no version list.');
  return manifest;
}
export async function discoverOfficialJavaVersions({fetchImpl=globalThis.fetch,includeLegacy=true,includeSnapshots=false}={}){
  const manifest=await readOfficialManifest(fetchImpl);
  const types=includeLegacy?new Set(['release','old_beta','old_alpha']):new Set(['release']);
  if(includeSnapshots)types.add('snapshot');
  return manifest.versions.filter(entry=>types.has(entry.type)&&typeof entry.id==='string').map(entry=>({
    version:entry.id,type:entry.type,releaseTime:entry.releaseTime??null,...versionSupport(entry.id)
  }));
}
/** Check whether Mojang offers a standalone server for one exact version. */
export async function inspectOfficialJavaVersion(version,{fetchImpl=globalThis.fetch}={}){
  if(typeof version!=='string'||!/^[A-Za-z0-9._-]{1,64}$/.test(version))throw new Error('Invalid official version ID.');
  const manifest=await readOfficialManifest(fetchImpl),entry=manifest.versions.find(candidate=>candidate.id===version);
  if(!entry)throw new Error(`Version ${version} is absent from the official launcher manifest.`);
  const url=new URL(entry.url);
  if(url.protocol!=='https:'||url.hostname!=='piston-meta.mojang.com')throw new Error('Unexpected official version metadata host.');
  const response=await fetchImpl(url.href);
  if(!response?.ok)throw new Error(`Official metadata unavailable for ${version}: ${response?.status??'no response'}`);
  const metadata=await response.json(),server=metadata?.downloads?.server;
  if(server?.url){const download=new URL(server.url);if(download.protocol!=='https:'||!['piston-data.mojang.com','launcher.mojang.com'].includes(download.hostname))throw new Error('Unexpected official server download host.');}
  return {version,type:entry.type,releaseTime:entry.releaseTime??null,officialServer:Boolean(server?.url&&server?.sha1),serverDownload:server?.url&&server?.sha1?{url:server.url,sha1:server.sha1,size:server.size??null}:null,support:versionSupport(version)};
}
