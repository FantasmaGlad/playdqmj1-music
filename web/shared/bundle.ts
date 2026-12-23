import { join, relative } from "node:path";
import { build } from "esbuild";

export type BundleOptions = {
  workers?: Readonly<Record<string, string>>;
  modules?: Readonly<Record<string, string>>;
};

type Job = { source: string; output: string; entries: readonly string[]; modules: Record<string, string>; define: Record<string, string> };

async function compile({ source, output, entries, modules, define }: Job): Promise<string[]> {
  const { metafile } = await build({
    absWorkingDir: source,
    entryPoints: [...entries],
    bundle: true,
    format: "esm",
    target: "es2023",
    minify: true,
    legalComments: "none",
    charset: "utf8",
    outdir: join(output, "assets"),
    entryNames: "[name]-[hash]",
    assetNames: "[name]-[hash]",
    publicPath: "/assets",
    loader: { ".wasm": "file" },
    alias: modules,
    define,
    metafile: true,
    logLevel: "silent",
  });
  const packaged = Object.keys(metafile.inputs).find((input) => input.includes("node_modules/"));
  if (packaged) throw new Error(`${packaged} would be published without its license`);
  const urls = new Map(
    Object.entries(metafile.outputs).map(([path, { entryPoint }]) => [entryPoint, `/${relative(output, join(source, path))}`]),
  );
  return entries.map((entry) => {
    const url = urls.get(entry);
    if (!url) throw new Error(`${entry} has no output`);
    return url;
  });
}

export async function bundle(
  source: string,
  entries: readonly string[],
  output: string,
  { workers = {}, modules = {} }: BundleOptions = {},
): Promise<string[]> {
  const aliases = Object.fromEntries(Object.entries(modules).map(([name, path]) => [name, join(source, path)]));
  const names = Object.keys(workers);
  const job = { source, output, modules: aliases };
  const urls = names.length === 0 ? [] : await compile({ ...job, entries: Object.values(workers), define: {} });
  const define = Object.fromEntries(names.map((name, index) => [name, JSON.stringify(urls[index])]));
  return compile({ ...job, entries, define });
}
