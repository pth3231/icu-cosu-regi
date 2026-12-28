// What `npm run build` writes about its files. The type check also runs before the first build.
declare module "*/files.json" {
  export const outputs: Record<string, { entryPoint?: string }>;
}
