import type { Child } from "hono/jsx";

export const Layout = ({
  title,
  signedIn = false,
  children,
}: {
  title: string;
  signedIn?: boolean;
  children?: Child;
}) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title}</title>
      <link rel="stylesheet" href="/app.css" />
      <script src="/vendor/htmx.min.js" defer></script>
      <script src="/app.js" defer></script>
    </head>
    <body class="min-h-screen bg-stone-50 text-stone-900 antialiased">
      <header class="mx-auto flex max-w-5xl justify-end p-6 pb-0">
        {signedIn ? (
          <span class="text-sm text-stone-600">Signed in</span>
        ) : (
          <a class="text-sm underline" href="/auth/login">
            Sign in with Google
          </a>
        )}
      </header>
      <main class="mx-auto max-w-5xl p-6">{children}</main>
    </body>
  </html>
);
