/** Above a posted form that was not saved: how to send what was typed after all. */
export const SignInAgain = ({ otherAccount = false }: { otherAccount?: boolean }) => (
  <div role="alert" class="tt-error" tabindex={-1} autofocus>
    <p>
      {otherAccount ? "This page belongs to another account" : "You were signed out"}, so nothing
      was saved. Keep this page open, sign in{otherAccount && " to that account"} in a new tab, then
      send this form again.
    </p>
    <a
      href={otherAccount ? "/auth/login?prompt=select_account" : "/auth/login"}
      target="_blank"
      class="inline-flex min-h-11 items-center underline underline-offset-4"
      rel="noopener"
    >
      Sign in (new tab)
    </a>
  </div>
);
