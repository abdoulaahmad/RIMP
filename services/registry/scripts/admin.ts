// Operator commands for a registry database.
//   npm run admin -w @rimp/registry -- <command>
//
//   add-publisher <domain>
//   add-key <domain> <kid> <public key, base64url>
//   issue-token <domain>            prints the token once; only its hash is stored
//   revoke-token <token>
//   revoke-key <domain> <kid>
//   list
import * as admin from "../src/admin.ts";
import { openDatabase } from "./database.ts";

const [command, ...args] = process.argv.slice(2);
const need = (n: number) => {
  if (args.length !== n) {
    console.error(`"${command}" takes ${n} argument(s). See the top of scripts/admin.ts.`);
    process.exit(2);
  }
  return args as string[];
};

const { db, applied, where } = await openDatabase();
if (applied.length) console.log(`applied migrations: ${applied.join(", ")}`);
console.log(`database: ${where}`);

switch (command) {
  case "add-publisher": {
    const [domain] = need(1);
    await admin.addPublisher(db, domain!);
    console.log(`publisher ${domain} is present`);
    break;
  }
  case "add-key": {
    const [domain, kid, key] = need(3);
    await admin.addKey(db, domain!, kid!, key!);
    console.log(`key ${kid} added for ${domain}`);
    break;
  }
  case "issue-token": {
    const [domain] = need(1);
    console.log(`token for ${domain} (shown once, keep it secret):\n${await admin.issueToken(db, domain!)}`);
    break;
  }
  case "revoke-token": {
    const [token] = need(1);
    console.log((await admin.revokeToken(db, token!)) ? "token revoked" : "no such active token");
    break;
  }
  case "revoke-key": {
    const [domain, kid] = need(2);
    console.log((await admin.revokeKey(db, domain!, kid!)) ? "key revoked" : "no such active key");
    break;
  }
  case "list": {
    console.table(await db.query("SELECT p.id AS publisher, k.kid, k.revoked_at IS NOT NULL AS key_revoked FROM publishers p LEFT JOIN publisher_keys k ON k.publisher_id = p.id ORDER BY 1, 2"));
    console.table(await db.query("SELECT m.id AS media, m.publisher_id AS publisher, (SELECT max(revision) FROM manifests WHERE media_id = m.id) AS latest, (SELECT count(*)::int FROM descriptors WHERE media_id = m.id) AS descriptors FROM media m ORDER BY m.created_at"));
    break;
  }
  default:
    console.error("commands: add-publisher, add-key, issue-token, revoke-token, revoke-key, list");
    process.exitCode = 2;
}
await db.close();
