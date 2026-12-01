import { getIO } from '../socket/socketServer.js';

// Called only after commit. Socket.IO is an optional refresh hint; the durable
// histories remain the source of truth and polling recovers missed messages.
export function emitServiceRequestActivityChanged() {
  try { getIO().to('service-request-notifications').emit('service-request:changed'); }
  catch { /* HTTP workers and tests may run without Socket.IO. */ }
}
