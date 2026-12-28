// Manual check that the stored login still gets into ICUMap. Prints one line and nothing else.
import { SignInError, signIn } from "./signin.ts";

const user = process.env.ICU_USER;
const password = process.env.ICU_PASS;
if (!user || !password) {
  console.error("ICU_USER and ICU_PASS must be set");
  process.exit(2);
}

try {
  await signIn({ start: "https://campus.icu.ac.jp/icumap/ehb/SearchCO.aspx", user, password });
  console.log("login ok");
} catch (e) {
  console.error(`login failed: ${e instanceof SignInError ? e.code : "unexpected"}`);
  process.exit(1);
}
