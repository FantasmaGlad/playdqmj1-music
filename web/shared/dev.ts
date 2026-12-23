import { createReadStream, statSync, watch } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { extname, join, normalize, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { MUSIC } from "../music/site.ts";
import { writeSite } from "./output.ts";
import type { Site } from "./site.ts";

const HOST = "127.0.0.1";
const POLICY =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};
const RELOAD = "/dev/reload.js";
const CHANGES = "/dev/changes";
const RELOAD_SCRIPT = `const changes = new EventSource("${CHANGES}");
let lost = false;
changes.addEventListener("change", () => location.reload());
changes.addEventListener("error", () => { lost = true; });
changes.addEventListener("open", () => { if (lost) location.reload(); });
`;
const REBUILD_DELAY_MS = 80;

const HEADERS = {
  "Content-Security-Policy": POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

function fileOf(folder: string, url: string): string | null {
  const address = URL.parse(url, `http://${HOST}`);
  if (address === null) return null;
  const path = normalize(join(folder, address.pathname));
  if (path !== folder && !path.startsWith(folder + sep)) return null;
  const file = path.endsWith(sep) || path === folder ? join(path, "index.html") : path;
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

function sendFile(folder: string, request: IncomingMessage, response: ServerResponse): void {
  const file = fileOf(folder, request.url ?? "/");
  const status = file === null ? 404 : 200;
  const type = TYPES[extname(file ?? ".html")] ?? "application/octet-stream";
  response.writeHead(status, { ...HEADERS, "Content-Type": type });
  const body = createReadStream(file ?? join(folder, "404.html"));
  body.on("error", (error) => response.destroy(error));
  if (type.startsWith("text/html")) {
    body.on("end", () => response.end(`<script type="module" src="${RELOAD}"></script>\n`));
    body.pipe(response, { end: false });
  } else body.pipe(response);
}

export type DevServer = { url: string; close: () => Promise<void> };

export async function serve(site: Site, folder: string, port: number, watched: readonly string[]): Promise<DevServer> {
  const pages = new Set<ServerResponse>();
  const rebuild = async (): Promise<void> => {
    const start = performance.now();
    try {
      await writeSite(site, folder);
      console.log(`built in ${Math.round(performance.now() - start)} ms`);
      for (const page of pages) page.write("event: change\ndata: \n\n");
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
    }
  };
  const server = createServer((request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") response.writeHead(405, HEADERS).end();
    else if (request.url === RELOAD) response.writeHead(200, { ...HEADERS, "Content-Type": TYPES[".js"] }).end(RELOAD_SCRIPT);
    else if (request.url === CHANGES) {
      response.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream" }).write("\n");
      pages.add(response);
      response.on("close", () => pages.delete(response));
    } else sendFile(folder, request, response);
  });
  await writeSite(site, folder);
  let timer: NodeJS.Timeout | undefined;
  const watchers = watched.map((path) =>
    watch(path, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(rebuild, REBUILD_DELAY_MS);
    }),
  );
  await new Promise<void>((ready, failed) => server.once("error", failed).listen(port, HOST, ready));
  const address = server.address();
  const close = async (): Promise<void> => {
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
  };
  return { url: `http://${HOST}:${typeof address === "object" && address ? address.port : port}/`, close };
}

function withEngine(site: Site, engine: string | undefined): Site {
  if (engine === undefined || !site.modules) return site;
  const folder = relative(site.folder, resolve(engine));
  const modules = Object.entries(site.modules).map(([name, path]) => [name, join(folder, path.slice(path.lastIndexOf("/") + 1))]);
  return { ...site, modules: Object.fromEntries(modules) };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { port: { type: "string", default: "4174" }, engine: { type: "string" } } });
  const root = join(import.meta.dirname, "../..");
  const watched = [join(root, "web"), ...(values.engine === undefined ? [] : [resolve(values.engine)])];
  const { url } = await serve(withEngine(MUSIC, values.engine), join(root, "dist/dev/music"), Number(values.port), watched);
  console.log(url);
}
