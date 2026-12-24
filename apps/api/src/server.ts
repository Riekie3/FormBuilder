import "dotenv/config";
import { createApp } from "./app";
import { env } from "./env";
import { scheduleCleanup } from "./lib/cleanup";
import { createFirstAdmin } from "./lib/users";

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`Smart Form Builder API listening on port ${env.PORT}`);
  scheduleCleanup();
  createFirstAdmin().catch((err) => console.error("Could not create the first admin", err));
});
