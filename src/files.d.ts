// What `npm run build` writes about its files. The type check also runs before the first build.
declare module "*/files.json" {
  export const outputs: Record<string, { entryPoint?: string }>;
}

// The Worker types declare the HTMLRewriter's `Element.append` over the DOM's. This keeps the DOM one.
interface Element {
  append(...nodes: (Node | string)[]): void;
}
