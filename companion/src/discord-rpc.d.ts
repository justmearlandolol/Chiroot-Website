/**
 * Minimal type declarations for the `discord-rpc` package, which does not
 * ship its own types. Only the surface used by the companion is declared;
 * the wrapper in rpc-client.ts adapts it to the RpcTransport interface.
 */
declare module 'discord-rpc' {
  export interface ClientOptions {
    transport?: 'ipc' | 'pipe';
  }

  export class Client {
    constructor(options?: ClientOptions);
    login(options: { clientId: string }): Promise<void>;
    setActivity(activity: unknown): Promise<void>;
    clearActivity(): Promise<void>;
    destroy(): void;
    on(event: string, listener: (...args: unknown[]) => void): this;
    off(event: string, listener: (...args: unknown[]) => void): this;
  }
}
