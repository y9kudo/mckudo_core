// Release IDs are exact. Never guess a snapshot's wire format from its minor version.
export const JAVA_RELEASE_PROTOCOLS = Object.freeze({
  '1.16':735, '1.16.1':736, '1.16.2':751, '1.16.3':753, '1.16.4':754, '1.16.5':754,
  '1.17':755, '1.17.1':756,
  '1.18':757, '1.18.1':757, '1.18.2':758,
  '1.19':759, '1.19.1':760, '1.19.2':760, '1.19.3':761, '1.19.4':762,
  '1.20':763, '1.20.1':763, '1.20.2':764, '1.20.3':765, '1.20.4':765, '1.20.5':766, '1.20.6':766,
  '1.21':767, '1.21.1':767, '1.21.2':768, '1.21.3':768, '1.21.4':769, '1.21.5':770,
  '1.21.6':771, '1.21.7':772, '1.21.8':772, '1.21.9':773, '1.21.10':773, '1.21.11':774,
  '26.1':775, '26.1.1':775, '26.1.2':775, '26.2':776, '26.3':777, '26.4':778, '26.4.1':779
});
export const JAVA_RELEASES = Object.freeze(Object.keys(JAVA_RELEASE_PROTOCOLS));
const validPort = n => Number.isInteger(n) && n > 0 && n <= 65535;

/** The backend stays the identity of the world. A proxy is a separate, explicit local socket. */
export function resolveJavaRoute({version='1.21.1', host='127.0.0.1', port=25565, viaProxy, auth='offline', realms}={}) {
  if (viaProxy === undefined) return Object.freeze({mode:'direct', version, host, port, wireVersion:version, wireHost:host, wirePort:port});
  if (typeof version !== 'string' || !Object.hasOwn(JAVA_RELEASE_PROTOCOLS, version)) throw new Error('ViaProxy requires an exact supported Java release ID.');
  if (!viaProxy || typeof viaProxy !== 'object' || Array.isArray(viaProxy) ||
      Object.keys(viaProxy).some(k=>k!=='port') || !validPort(viaProxy.port)) throw new Error('viaProxy requires a local {port} from 1 to 65535.');
  if (typeof host !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host) || !validPort(port)) throw new Error('Invalid Java backend host or port.');
  if (['127.0.0.1','localhost'].includes(host.toLowerCase()) && viaProxy.port===port) throw new Error('ViaProxy listener and backend must be different.');
  if (auth!=='offline' || realms) throw new Error('This ViaProxy route is for offline test servers only. Use a direct connection for Microsoft authentication.');
  return Object.freeze({mode:'viaproxy', version, host, port, wireVersion:'1.21.1', wireHost:'127.0.0.1', wirePort:viaProxy.port});
}

/** Arguments for a separately installed ViaProxy CLI. No downloads or process launches. */
export function viaProxyArgs(options) {
  const r = resolveJavaRoute(options);
  if(r.mode!=='viaproxy') throw new Error('Specify viaProxy: {port} to generate ViaProxy arguments.');
  return ['cli','--bind-address',r.wireHost+':'+r.wirePort,'--backend-address',r.host+':'+r.port];
}

/** Tested server-side settings for a private loopback lab with ViaProxy 3.5.1. */
export function localJavaServerProperties(options={}) {
  const route=resolveJavaRoute(options);
  if(!['127.0.0.1','localhost'].includes(route.host)||!validPort(route.port)||!JAVA_RELEASES.includes(route.version)){
    throw new Error('Local Java server settings require a supported release and a loopback backend.');
  }
  return {'server-ip':'127.0.0.1','server-port':route.port,'enable-query':false,'enable-rcon':false,
    ...(route.version==='26.4.1'&&route.mode==='viaproxy'?{'network-compression-threshold':-1}:{})};
}
