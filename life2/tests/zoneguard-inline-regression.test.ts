import { expect, test } from "bun:test";
import { decide, type ZoneRules } from "../lib/zones";
const rules: ZoneRules = { home: "/home/example", records_roots: ["/home/example/Records"], secret_basenames: ["credentials", "credentials.json", "id_rsa", "id_ed25519", ".jobspipe_key", ".netrc"], secret_suffixes: [".pem", ".key", "_key"], allow_basenames: [], case_insensitive: true };
const check = (command: string) => decide({tool_name:"Bash", tool_input:{command}, cwd:"/home/example/project"}, rules).decision;
const inventory = `bun -e 'import {loadSettings} from "./LIFEOS/CODEX/Bridge"; const s=loadSettings(); for(const [ev,groups] of Object.entries(s.hooks ?? {})) for(const g of groups as any[]) for(const h of g.hooks ?? []) console.log(JSON.stringify({event:ev,command:h.command}));'`;
test("quoted source is not a shell glob", () => expect(check(inventory)).toBe("allow"));
test.each(["cat /home/example/.env", "cat /home/example/Records/private.txt", "bun -e 'readFileSync(\"/home/example/.env\")'", "bun -e 'readFileSync(\"/home/example/Records/private.txt\")'", "cat /home/example/*.pem", "bun -e 'Bun.file(\"/home/example/*.pem\")'", "cat bun -e '/home/example/*.pem'"])("protected input remains denied: %s", (command) => expect(check(command)).toBe("deny"));
