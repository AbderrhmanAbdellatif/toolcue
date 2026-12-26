// Part of the build: puts the searches for popular servers into this package.
import { cpSync, rmSync } from "node:fs";

const own = new URL("data/searches/", import.meta.url);
rmSync(own, { recursive: true, force: true });
cpSync(new URL("../python/toolcue/searches/", import.meta.url), own, { recursive: true });
