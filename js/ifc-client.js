// Strana stránky pro worker: jednoduché volání s příslibem (Promise) a hlášením průběhu.
export class IfcClient {
  constructor() {
    this.worker = new Worker(new URL('./ifc-worker.js', import.meta.url), { type: 'module' });
    this.pending = new Map();
    this.counter = 0;
    this.worker.onmessage = (event) => {
      const message = event.data;
      const entry = this.pending.get(message.requestId);
      if (!entry) return;
      if (message.type === 'progress') { if (entry.onProgress) entry.onProgress(message.fraction, message.text); return; }
      this.pending.delete(message.requestId);
      if (message.type === 'error') entry.reject(new Error(message.message));
      else entry.resolve(message);
    };
    this.worker.onerror = (event) => {
      for (const entry of this.pending.values()) entry.reject(new Error('Čtení IFC selhalo: ' + (event.message || 'chyba workeru')));
      this.pending.clear();
    };
  }

  call(payload, transfer, onProgress) {
    return new Promise((resolve, reject) => {
      const requestId = ++this.counter;
      this.pending.set(requestId, { resolve, reject, onProgress });
      this.worker.postMessage({ ...payload, requestId }, transfer || []);
    });
  }

  async load(buffer, onProgress) { return (await this.call({ cmd: 'load', bytes: buffer }, [buffer], onProgress)).model; }
  async properties(modelID, id) { return (await this.call({ cmd: 'properties', modelID, id })).result; }
  async sets(modelID, ids, onProgress) { return (await this.call({ cmd: 'sets', modelID, ids }, [], onProgress)).result; }
  async index(modelID, ids, onProgress) { return (await this.call({ cmd: 'index', modelID, ids }, [], onProgress)).result; }
  async close(modelID) { await this.call({ cmd: 'close', modelID }); }
}
