import { join } from "node:path";
import { MUSIC } from "../music/site.ts";
import { writeSite } from "./output.ts";

const output = process.argv[2] ?? join(import.meta.dirname, "../../dist");

await writeSite(MUSIC, join(output, "music"));
