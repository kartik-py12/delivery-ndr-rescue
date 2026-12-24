import { getPool } from "../src/lib/db";
import { migrate } from "../src/lib/db/migrate";

migrate(getPool())
  .then((a) => {
    console.log(a.length ? `applied: ${a.join(", ")}` : "schema up to date");
    return getPool().end();
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
