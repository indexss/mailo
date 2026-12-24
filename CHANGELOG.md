# Changelog

What is new in each version of mailo, newest first. The line that installs mailo also updates it:

```sh
curl -fsSL https://raw.githubusercontent.com/indexss/mailo/main/install.sh | sh
```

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
