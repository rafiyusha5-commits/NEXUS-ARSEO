// What a branch may do with migrations: add new ones after those of the main branch, and leave those as they are.
import { execFileSync } from "node:child_process";

const FOLDER = "supabase/migrations";
export type Git = (args: string[], input?: string) => string;
export const gitIn = (folder: string): Git => (args, input) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 26 });

/** The state of the main branch to compare with. In GitHub Actions the checkout is the merge of the pull request into it. */
export function baseOf(git: Git, actions: boolean): string | null {
  if (actions) return git(["rev-parse", "HEAD^1"]).trim();
  try { return git(["merge-base", "HEAD", "origin/main"]).trim(); } catch { return null; }
}
export function migrationMistakes(git: Git, base: string, now: { name: string; path: string }[], read: (path: string) => string): string[] {
  const merged = new Map(git(["ls-tree", "-r", base, `${FOLDER}/`]).split("\n").filter(Boolean).map(line => {
    const [, hash, path] = /^\d+ blob (\w+)\t(.+)$/.exec(line)!;
    return [path.split("/").pop()!, hash] as const;
  }));
  const hashes = git(["hash-object", "--stdin-paths"], now.map(file => file.path).join("\n") + "\n").trim().split("\n");
  const here = new Map(now.map((file, index) => [file.name, hashes[index]])), last = [...merged.keys()].sort().at(-1) ?? "";
  return [
    ...[...merged.keys()].filter(name => !here.has(name)).map(name => `${name}: уже в main, её нельзя удалить или переименовать`),
    ...[...merged].filter(([name, hash]) => here.has(name) && here.get(name) !== hash).map(([name]) => `${name}: уже в main и может быть применена; исправление — новой миграцией`),
    // A smaller number than the last one is fine by itself: two branches worked at once. But the tests then apply it before
    // the later one and the database after it, so what both define ends up different.
    ...now.filter(file => !merged.has(file.name) && file.name < last).flatMap(file => {
      const mine = definedIn(read(file.path));
      return now.filter(other => merged.has(other.name) && other.name > file.name).flatMap(other =>
        [...definedIn(read(other.path))].filter(object => mine.has(object)).map(object => `${file.name}: ${object} определяет и ${other.name}, она уже в main; возьмите номер больше ${last.slice(0, 12)}`));
    }),
  ];
}
/** Functions, views, policies and triggers a migration creates or replaces. */
export function definedIn(sql: string): Set<string> {
  const text = sql.replace(/--.*$/gm, "");
  return new Set([
    ...[...text.matchAll(/\bcreate\s+(?:or\s+replace\s+)?(function|view)\s+([\w.]+)/gi)].map(match => `${match[1].toLowerCase()} ${match[2].toLowerCase()}`),
    ...[...text.matchAll(/\bcreate\s+(?:or\s+replace\s+)?(policy|trigger)\s+("[^"]+"|\w+)[\s\S]*?\bon\s+([\w.]+)/gi)].map(match => `${match[1].toLowerCase()} ${match[2]} on ${match[3].toLowerCase()}`),
  ]);
}
