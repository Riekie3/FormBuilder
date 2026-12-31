// Last resort, run on the server, for an admin who has lost both their phone
// and recovery codes:
//   node apps/api/dist/reset-2fa.js someone@example.com
import "dotenv/config";
import { prisma } from "./lib/prisma";
import { findUserByEmail, revokeSessions } from "./lib/users";
import { NO_TWO_FACTOR } from "./lib/twoFactor";
import { logActivity } from "./lib/activity";

async function main() {
  const email = process.argv[2];
  const user = email ? await findUserByEmail(email) : null;
  if (!user) throw new Error(email ? `No account for ${email}` : "Give the account's email address");
  await prisma.user.update({ where: { id: user.id }, data: NO_TWO_FACTOR });
  await revokeSessions(user.id);
  await logActivity(user.id, "2FA reset from the server", user.email);
  console.log(`Two-factor sign-in is off for ${user.email}.`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
