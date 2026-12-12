// Short-lived changes require a fresh observation, not negative training data.
const temporary = new Set(['STALE_WORLD','SERVER_CORRECTION','OCCUPIED','SUPPORT_CHANGED','UNLOADED','DYNAMIC_OBSTACLE']);
export const isTransientFailure = code => temporary.has(code);
