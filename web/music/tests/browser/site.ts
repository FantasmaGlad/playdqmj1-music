import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { CATALOG_TYPE, PATHS } from "../../docs/standards.ts";

const ROOT = join(import.meta.dirname, "../../../..");
const TYPES: Record<string, string> = { ".css": "text/css", ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };
const POLICY = /POLICY="([^"]+)"/.exec(readFileSync(join(ROOT, "scripts/check-published.sh"), "utf8"))?.[1] ?? "default-src 'none'";

export type Site = { readonly url: string; readonly gone: Set<RegExp>; readonly close: () => Promise<void> };

function fileOf(folder: string, path: string): Buffer | null {
  try {
    return readFileSync(join(folder, normalize(path)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function startSite(folder = process.env["STUDIO_SITE"] ?? join(ROOT, "dist/music")): Promise<Site> {
  const gone = new Set<RegExp>();
  const server = createServer(({ url = "/" }, response) => {
    const { pathname } = new URL(url, "http://127.0.0.1");
    const path = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
    const body = [...gone].some((pattern) => pattern.test(path)) ? null : fileOf(folder, path);
    response.writeHead(body ? 200 : 404, { "Content-Type": path === PATHS.catalog ? CATALOG_TYPE : (TYPES[extname(path)] ?? "text/plain"), "Content-Security-Policy": POLICY, "Cache-Control": "no-cache" });
    response.end(body);
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    gone,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
