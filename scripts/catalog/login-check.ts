// Manual check that the stored login still gets into ICUMap. Prints one line and nothing else.
import { openSession } from "./job.ts";
import { SignInError } from "./signin.ts";

try {
  await openSession();
  console.log("login ok");
} catch (e) {
  console.error(`login failed: ${e instanceof SignInError ? e.code : "unexpected"}`);
  process.exit(1);
}
