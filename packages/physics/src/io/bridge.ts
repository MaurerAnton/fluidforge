// SPDX-License-Identifier: AGPL-3.0-only
// Open JSON-RPC / OPC-UA-style external I/O variable bridge for hardware-in-the-loop and external PLC clients.

export interface ExternalIoMessage {
  jsonrpc: '2.0';
  id?: string | number;
  method?: 'readVariables' | 'writeVariables' | 'listNodes' | 'subscribe';
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
}

export type ExternalIoListener = (event: {
  timeS: number;
  outputs: Record<string, boolean | number>;
}) => void;

/**
 * Transport-agnostic virtual PLC / OPC-UA variable bridge.
 * Handles JSON-RPC 2.0 requests (compatible with WebSocket, stdio, or HTTP adapters)
 * so external controllers (OpenPLC, Python scripts, Node hardware adapters) can read
 * FluidForge sensors and write actuator/PLC inputs in real time.
 */
export class ExternalIoBridge {
  private externalInputs = new Map<string, boolean | number>();
  private publishedOutputs = new Map<string, boolean | number>();
  private listeners = new Set<ExternalIoListener>();
  private lastTimeS = 0;

  /** Called by external client to force/write input variables (e.g. 'SF1', 'I0', 'PLC.Q0'). */
  writeVariable(name: string, value: boolean | number): void {
    this.externalInputs.set(name, value);
  }

  clearInput(name: string): void {
    this.externalInputs.delete(name);
  }

  clearAllInputs(): void {
    this.externalInputs.clear();
  }

  getExternalInputs(): Record<string, boolean | number> {
    const out: Record<string, boolean | number> = {};
    for (const [k, v] of this.externalInputs) {
      out[k] = v;
    }
    return out;
  }

  /** Called by the simulation engine at the end of every step to publish live circuit variables. */
  publishOutputs(timeS: number, vars: Record<string, boolean | number>): void {
    this.lastTimeS = timeS;
    this.publishedOutputs.clear();
    for (const [k, v] of Object.entries(vars)) {
      this.publishedOutputs.set(k, v);
    }
    if (this.listeners.size > 0) {
      const snapshot = this.readAllOutputs();
      for (const listener of this.listeners) {
        listener({ timeS, outputs: snapshot });
      }
    }
  }

  readVariable(name: string): boolean | number | undefined {
    return this.publishedOutputs.get(name);
  }

  readAllOutputs(): Record<string, boolean | number> {
    const out: Record<string, boolean | number> = {};
    for (const [k, v] of this.publishedOutputs) {
      out[k] = v;
    }
    return out;
  }

  subscribe(listener: ExternalIoListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Processes a JSON-RPC 2.0 request string or object and returns a JSON-RPC 2.0 response. */
  handleJsonRpc(request: string | ExternalIoMessage): ExternalIoMessage {
    let msg: ExternalIoMessage;
    try {
      msg = typeof request === 'string' ? (JSON.parse(request) as ExternalIoMessage) : request;
    } catch {
      return { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' } };
    }

    const id = msg.id;
    switch (msg.method) {
      case 'listNodes':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            timeS: this.lastTimeS,
            inputs: Array.from(this.externalInputs.keys()),
            outputs: Array.from(this.publishedOutputs.keys()),
          },
        };
      case 'readVariables': {
        const names = Array.isArray(msg.params?.names) ? (msg.params.names as string[]) : null;
        if (!names) {
          return { jsonrpc: '2.0', id, result: { timeS: this.lastTimeS, values: this.readAllOutputs() } };
        }
        const values: Record<string, boolean | number | null> = {};
        for (const name of names) {
          const val = this.publishedOutputs.get(name);
          values[name] = val === undefined ? null : val;
        }
        return { jsonrpc: '2.0', id, result: { timeS: this.lastTimeS, values } };
      }
      case 'writeVariables': {
        const values = msg.params?.values;
        if (!values || typeof values !== 'object') {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params: expected values object' } };
        }
        let updated = 0;
        for (const [k, v] of Object.entries(values as Record<string, unknown>)) {
          if (typeof v === 'boolean' || typeof v === 'number') {
            this.externalInputs.set(k, v);
            updated++;
          } else if (v === null) {
            this.externalInputs.delete(k);
            updated++;
          }
        }
        return { jsonrpc: '2.0', id, result: { updated } };
      }
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${String(msg.method)}` } };
    }
  }
}
