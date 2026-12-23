import { join, relative } from "node:path";
import { build } from "esbuild";

export async function bundle(source: string, entries: readonly string[], output: string): Promise<string[]> {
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
