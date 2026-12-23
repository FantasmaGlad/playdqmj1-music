import type { Origin } from "./origin.ts";

const OWN_CRATE = /^playdqmj1-/;

function component(line: string) {
  const [name, version, license, ...rest] = line.split("\t");
  if (!name || !version || !license || rest.length > 0) throw new Error(`"${line}" is not a crate, a version and a license`);
  const reference = `${name}@${version}`;
  return {
    type: "library",
    "bom-ref": reference,
    name,
    version,
    licenses: [{ expression: license.replaceAll("/", " OR ") }],
    ...(OWN_CRATE.test(name) ? {} : { purl: `pkg:cargo/${reference}` }),
  };
}

export function billOfMaterials(name: string, { version, commit, core, client }: Origin, date: number, crates: string) {
  const components = crates.trimEnd().split("\n").map(component);
  const site = `${name}@${version}`;
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      timestamp: new Date(date * 1000).toISOString(),
      component: {
        type: "application",
        "bom-ref": site,
        name,
        version,
        purl: `pkg:github/fantasmaglad/${name}@${commit}`,
        properties: [
          { name: "playdqmj1:core", value: core },
          { name: "playdqmj1:client", value: client },
        ],
      },
    },
    components,
    dependencies: [{ ref: site, dependsOn: components.map((entry) => entry["bom-ref"]) }],
  };
}
