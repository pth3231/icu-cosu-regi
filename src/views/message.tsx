import type { ComponentProps } from "hono/jsx";
import { Layout } from "./layout";

type Props = Pick<ComponentProps<typeof Layout>, "title" | "user" | "tab"> & {
  text: string;
  link?: { href: string; text: string };
};

export const HOME = { href: "/", text: "Back to home" };

/** A short page for a request that cannot be answered. The caller sets the status. */
export const MessagePage = ({ title, text, user, tab, link }: Props) => (
  <Layout title={title} user={user} tab={tab}>
    <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
    <p class="mt-2 max-w-prose text-ink-soft">{text}</p>
    {link && (
      <a href={link.href} class="btn btn-primary mt-5">
        {link.text}
      </a>
    )}
  </Layout>
);
