# Add a plan to Google Calendar (design)

Issue: #215. Follows [the calendar file](4-calendar-export.md) (#139), which stays for other calendars.
Status: waiting for the owner's approval. Google's pages were read on 2026-12-23.

## Goal

A signed-in student puts a plan on Google Calendar in one tap, on a phone or a computer, and taps again after changing the plan.

## Out of scope

- Updating without a tap. It would mean storing a lasting key to each student's calendar.
- Reading or changing the student's other calendars.
- Google accounts other than the one the student signs in with.

## Approaches

| Approach | Trade-off | |
|---|---|---|
| A. One tap, repeated when needed | Students must remember to tap again | Chosen by the owner |
| B. Always in sync | Stores a lasting key for each student | Not chosen |
| C. Subscribe by link | Needs a computer and a public link; Google gives no refresh time | Not chosen |

## What the student sees

The Calendar dialog gets one more button, for signed-in students:

```
Calendar file
2026 Winter classes: 2026-12-04 to 2027-02-22
[ Add to Google Calendar ]  [ Download file ]  [ Close ]
Creates or updates the calendar "ICU 2026 Winter". Changes you
made to classes in that calendar are replaced.
```

1. The tap saves the plan if it has unsaved changes. If the save fails, it stops there.
2. Google asks for access the first time.
3. The student returns to the timetable with "Added to Google Calendar", or with a message that says what went wrong.

## Decisions

| Decision | Reason |
|---|---|
| Ask only for `calendar.app.created`, with `openid email` | It covers only calendars this app made. The email part proves it is the same account |
| Ask at the tap, never at sign-in | Students who do not use it see no new permission |
| Use the access token once. Never store or log it, and do not ask for a refresh token | There is nothing lasting to steal |
| One calendar for each term, named "ICU 2026 Winter" | It can be hidden or deleted in one step. Another plan of the term replaces it |
| Keep only the calendar's id, for each student and term | Needed to update the same calendar |
| Update inside the same calendar | The student's colour and reminders for the calendar stay |
| Add the new classes first, then remove the old ones | A failure halfway leaves repeated classes, never missing ones. The next tap cleans up |
| Build events from the same function as the calendar file | One set of rules for times, holidays and courses left out |
| A setting, off by default, shows the button | Code can be released before Google's review is done |

## Flow

1. `POST /calendar/google` with the term and plan number. Signed in, same site only. Checks that the plan has classes to export, stores state, nonce, PKCE verifier, term and plan in a short signed cookie, and sends the student to Google with their address filled in.
2. `GET /calendar/google/callback`. Checks the state, exchanges the code, and checks that the account is the signed-in student and that the calendar permission was granted. A student can refuse only that part.
3. With the token: find or create the calendar, list its events, add the new ones in one batch, remove the old ones in a second batch. Every answer inside a batch is checked, because Google may accept some calls and refuse others.
4. If the stored calendar no longer exists, make a new one and store its id.
5. Redirect to the timetable with a fixed result code. No text from Google is shown or put in the address.

A second tap while the first is still running can repeat classes. The next tap cleans up.

## Data

One table, in the next free migration:

```sql
CREATE TABLE google_calendars (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  PRIMARY KEY (user_id, term)
);
```

Rows go when the term's plans are cleaned up. The privacy page says that the id is kept and that no token is.

## Messages

| Case | Result |
|---|---|
| Access refused, or the calendar part not ticked | "Google Calendar was not changed. Allow access to add your classes." |
| Another Google account | "Use the ICU account you signed in with." |
| Blocked by ICU's administrators | Google shows its own page. The dialog still offers the file |
| Google fails before anything is added | "Google Calendar did not answer. Try again." |
| Google fails halfway | "Some classes may be repeated. Tap again to finish." |
| Term without dates, or nothing to export | The button is hidden, as the download is |

## Free-tier cost

Two dynamic requests for each tap, about five calls to Google, and one D1 write for each term the first time. [Google's normal tier is free](https://developers.google.com/workspace/calendar/api/guides/quota).

## Needs the owner, before the code

1. **The permission's label.** In the Google Cloud project, open the scopes page and add `calendar.app.created`. Read whether it is listed as sensitive.
   - Not sensitive: no review for it.
   - Sensitive: [Google's review](https://support.google.com/cloud/answer/13464321) needs a home page and privacy page on a domain you own, a reason, and a demo video. It [can take months](https://support.google.com/cloud/answer/13463073). Whether a `workers.dev` address counts as a domain you own is not confirmed.
2. **Turn on the Calendar API** in that project, and add the callback address for the live site and for local work.
3. **One trial with your ICU account,** to learn whether ICU blocks outside apps from calendars.

## Tests first

A stand-in for Google answers in the tests. No test calls Google.

- State, account and permission checks; a cross-site post; a signed-out visitor; another student's plan.
- First tap, second tap after a change, another plan of the term, a deleted calendar.
- Failure at each call, and a batch with one refused item.
- The events equal the calendar file's for the same plan, including skipped days.
- No token in the database, the logs, the address or the page.
- Browser: the button for signed-in and signed-out students, unsaved changes, each message, phone and laptop.
