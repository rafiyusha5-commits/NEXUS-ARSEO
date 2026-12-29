// The repository as the tests of tests/guards see it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export const root = resolve(import.meta.dirname, "../..");
const SKIPPED = new Set(["node_modules", ".next", ".git", "out", "build", ".venv"]);
/** Paths of the files below a folder, from the root of the repository, with forward slashes. */
export function list(folder: string, kind: RegExp): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap(entry =>
    SKIPPED.has(entry.name) || entry.name.startsWith("node_modules") ? [] : entry.isDirectory() ? list(join(folder, entry.name), kind)
      : kind.test(entry.name) ? [relative(root, join(root, folder, entry.name)).replaceAll("\\", "/")] : []).sort();
}
export const read = (path: string) => readFileSync(join(root, path), "utf8").replaceAll("\r\n", "\n");
