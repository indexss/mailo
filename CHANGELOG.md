# Changelog

What is new in each version of mailo, newest first. From 0.3.1 on mailo can update itself. The line that installs it also updates it:

```sh
curl -fsSL https://raw.githubusercontent.com/indexss/mailo/main/install.sh | sh
```

## 0.3.1 (2026-12-24)

mailo finds the events in your mail, reminds you before they start, and can now update itself.

### New

- **Events from your mail.** When a mail settles a dinner, a meeting or a flight, the event stands above the mail with its time and place. Add it with one press, change it first, or close it for good. Nothing goes into your calendar by itself. For older mail you choose the mailboxes and how far back to look.
- **Reminders before events.** 15 minutes before, unless you choose other times: for all calendars, for one calendar or for a single event. You can also be reminded again in 5 minutes.
- **Change and delete events** in mailo, in the calendars you can write to.
- **More calendars.** Mailboxes you sign in to with your browser can show their calendar too. You allow it once, on your provider's own page.
- **Updates inside mailo.** It looks for a new version once a day, tells you what is new, and installs it when you say so, but never while you are writing a mail.

### Better

- The to-do of a mail stands right below its summary, in full. Tick it off, change its date or delete it there.
- Click a calendar's name to see its next events and go straight to one.
- The assistant can do all of this for you as well. It asks before it changes three or more to-dos at once, and before it changes or deletes an event.

### Fixed

- In a narrow settings window, the line about how fast a mailbox gets its mail is no longer cut off.
- Signing in with the browser no longer fails when another program happens to use the same port.

### Good to know

- To get from 0.3.0 to this version, run the install line from the README once more. After that mailo can do it itself. After an update macOS may ask once for your Keychain password.
- Reminders appear only while mailo is running.
- Repeating events, and events somebody else invited you to, cannot be changed in mailo yet.
- Some companies and schools do not let other apps read their calendars.

## 0.3.0 (2026-12-23)

mailo has a calendar now, right next to your mail.

### New

- **Calendar.** See the calendars of your mailboxes, of any CalDAV account, and calendars you subscribe to by link, by day or by week. Give each its own color and name, hide those you do not need, or make a new one in your account if the account allows it.
- **Events in one sentence.** Write "Friday 3pm paper with Jonas, one hour" and mailo fills in the rest. You see the whole event and what it overlaps before it is added, and you can invite people.
- **Drag over free time** to add an event or a to-do at exactly those hours. The hours you plan for a to-do are kept apart from its deadline.
- **Invitations in the mail.** An invitation shows the rest of your day around it. Accept, say maybe or decline without leaving the mail. If it was changed or called off later, mailo says so.
- **The assistant knows your calendar.** It can look for free time, prepare events, answer invitations and manage your calendars. It asks before it adds an event or answers for you.

### Better

- The assistant finds mail faster: it searches in several places at the same time, and does not wait again for a mailbox that cannot be reached.
- You can delete a to-do, not only finish it.

### Fixed

- A mail is no longer sent twice when the connection breaks at the last moment. mailo tells you that it may have gone out already and where to look.
- A mail that did not go out because mailo was closed comes back to your drafts, with the last words you wrote.
- The installer no longer stops with "unbound variable" in some terminals.

### Good to know

- Events cannot be changed or called off in mailo yet. Do that in the calendar they belong to.
- Calendars you subscribe to by link can only be read.

## 0.2.0 (2026-12-22)

### New

- **Mailboxes that sign in with your browser.** If your provider has no app passwords, choose it in Settings and sign in on its own page. mailo never sees your password, and new mail arrives by push as everywhere else.
- **Right click while writing** to cut, copy, paste or select all, in mails and in signatures.

### Fixed

- A signature pasted in one piece keeps its lines when you open it again.

## 0.1.0 (2026-12-22)

The first version, for macOS 14 and newer, on Apple silicon and Intel.

- **Summaries.** Every mail gets a clear title and a few short points in your language, with the original right below.
- **To-dos.** The AI writes down what a mail asks of you, with the deadline if there is one.
- **Assistant.** Ask about your mail or tell it what to do. It asks before it moves or deletes mail, and you can undo what it did.
- **Memory.** The assistant learns what you like, and you can read, edit or erase all of it.
- **Suggestions.** See who is waiting for your answer and which mail can go to the archive.
- **Smart labels.** Describe a label in your own words and new mail is sorted into it.
- **Your own mailboxes and your own AI key.** New mail arrives by push where the server offers it. Mail is stored on your computer, and passwords and the key in its keychain.
