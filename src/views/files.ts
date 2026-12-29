import { outputs } from "../../.build/files.json";

/** The address of a file made by `npm run build`. Its name changes with its content, so browsers keep it for good. */
export const built = (source: string) =>
  Object.entries(outputs)
    .find(([, file]) => file.entryPoint === source)?.[0]
    .replace("public", "");
