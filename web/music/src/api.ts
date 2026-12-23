import type { Call, MethodHelp } from "./engine/contract.ts";
import { RequestError } from "./engine/contract.ts";
import type { Session } from "./engine/session.ts";

export type PageMethod = {
  readonly help: string;
  readonly params: { readonly type: string; readonly properties: object; readonly required?: readonly string[]; readonly additionalProperties?: boolean };
  readonly result: object;
  readonly example: Record<string, unknown>;
  run(params: Record<string, unknown>): unknown;
};
export type PageMethods = Readonly<Record<string, PageMethod>>;

export type Api = {
  request<T = unknown>(call: Call): Promise<T>;
  describe(): Promise<readonly MethodHelp[]>;
  on(name: string, listener: (params: unknown) => void): () => void;
  loadRom(file: Blob | ArrayBuffer): Promise<unknown>;
  takeExport(): Promise<Blob | null>;
};

type ApiEvents = { before(method: string): void; after(method: string): void };

function checkedCall(value: unknown): Required<Call> {
  const { method, params = {} } = (typeof value === "object" && value !== null ? value : {}) as Partial<Call>;
  if (typeof method !== "string") throw new RequestError(-32600, "a request has a method", null);
  if (typeof params !== "object" || params === null || Array.isArray(params)) throw new RequestError(-32602, "params is an object", null);
  return { method, params };
}

function onlyKnown(name: string, { params: { properties } }: PageMethod, given: Record<string, unknown>): void {
  for (const each of Object.keys(given)) if (!Object.hasOwn(properties, each)) throw new RequestError(-32602, `${name} takes no ${each}`, "unsupported");
}

export function pageApi(session: Session, methods: PageMethods, events: ApiEvents): Api {
  const request = async <T>(value: Call): Promise<T> => {
    const { method, params } = checkedCall(value);
    events.before(method);
    const page = Object.hasOwn(methods, method) ? methods[method] : undefined;
    if (page) onlyKnown(method, page, params);
    const result = page ? await page.run(params) : session.request(Object.keys(params).length === 0 ? { method } : { method, params });
    events.after(method);
    return result as T;
  };
  return Object.freeze({
    request,
    describe: async () => {
      const engine = session.request<MethodHelp[]>({ method: "describe" });
      const page = Object.entries(methods).map(([name, { help, params, result, example }]) => ({ name, help, params, result, example }));
      return [...engine, ...page];
    },
    on: (name: string, listener: (params: unknown) => void) => {
      if (typeof listener !== "function") throw new RequestError(-32602, "a listener is a function", null);
      return session.on(name, (params) => {
        try {
          listener(structuredClone(params));
        } catch (error) {
          console.error(error);
        }
      });
    },
    loadRom: (file: Blob | ArrayBuffer) => request({ method: "rom.load", params: { file } }),
    takeExport: () => request<Blob | null>({ method: "export.take" }),
  });
}

declare global {
  interface Window {
    playdqmj1Music?: Api;
  }
}
