<img src="assets/banner.png" alt="mailo. The unexamined inbox is not worth keeping." width="100%">

<h1 align="center">mailo</h1>

<p align="center">
<a href="https://github.com/indexss/mailo/releases/latest"><img src="https://img.shields.io/github/v/release/indexss/mailo?label=release&amp;style=flat-square&amp;labelColor=04163F&amp;color=0A62F0" alt="Latest release"></a>
<a href="#begin"><img src="https://img.shields.io/badge/macOS-14%2B-0A62F0?style=flat-square&amp;labelColor=04163F&amp;color=0A62F0" alt="macOS 14 or newer"></a>
<a href="#begin"><img src="https://img.shields.io/badge/AI-your%20own%20key-0A62F0?style=flat-square&amp;labelColor=04163F&amp;color=0A62F0" alt="AI with your own key"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-noncommercial-0A62F0?style=flat-square&amp;labelColor=04163F&amp;color=0A62F0" alt="Noncommercial license"></a>
</p>

<p align="center">A native mail app that reads your mail before you do. Your mailboxes, your own AI key, no server in between.</p>

```sh
curl -fsSL https://raw.githubusercontent.com/indexss/mailo/main/install.sh | sh
```

### Summaries

Every mail gets a clear title and a few short points in your language. The original is right below.

<img src="assets/summary.png" alt="Summaries. Every mail gets a clear title and a few short points, in your language. The original is right below." width="100%">

### To-dos

The AI reads each new mail and writes down what you have to do, with the deadline if the mail names one. One click opens the mail it came from.

<img src="assets/todos.png" alt="To-dos. The AI reads each new mail and writes down what you have to do, with the deadline if there is one. One click opens the mail." width="100%">

### Calendar

Your calendars sit next to your mail: those of your mailboxes, any CalDAV account, and calendars you subscribe to by link. Each has its own color. Say an event in one sentence, or drag over free time to add an event or a to-do. You see what it overlaps before anything is added, and events go back to the calendar they belong to. When a mail settles a date, its event stands above the mail, ready to add, and mailo reminds you before it starts.

<img src="assets/calendar.png" alt="Calendar. Say it in a sentence, or drag over free time. mailo fills in the rest and shows what it overlaps before anything is added." width="100%">

### Invitations

An invitation shows your day around it. Accept, say maybe or decline without leaving the mail, and it goes into your calendar.

<img src="assets/invitation.png" alt="Invitations. An invitation shows what else is on that day and what it overlaps. Accept, say maybe or decline without leaving the mail." width="100%">

### Assistant

Ask about your mail, or tell it what to do: find, sort, archive, delete, draft a reply, add an event. It asks before it moves or deletes mail, and you can undo what it did.

<img src="assets/assistant.png" alt="Assistant. Ask about your mail, or tell it what to do: find, sort, archive, delete, reply. It asks before it moves or deletes mail, and you can undo it." width="100%">

### Memory

The assistant keeps learning what you like. Tell it once, and it changes its rules on the spot. It also picks up habits from what you star, what you archive, and how you change your to-dos. You can read, edit or erase everything it has learned.

<img src="assets/memory.png" alt="Memory. The assistant keeps learning what you like. Tell it once and it changes its rules. It also learns from what you do, and you can edit or erase all of it." width="100%">

### Suggestions

See who is waiting for your answer, which replies to write, and which mail can be archived. Archive it all in one click.

<img src="assets/suggestions.png" alt="Suggestions. See who is waiting for your answer, which replies to write, and which mail can go to the archive." width="100%">

### Smart labels

Describe a label in your own words and new mail is sorted into it. Move mail in or out and the label learns from it.

<img src="assets/labels.png" alt="Smart labels. Describe a label in your own words and new mail is sorted into it. Move mail in or out, and the label learns." width="100%">

## Begin

1. Run the line above. mailo is out first on macOS 14 and newer, Apple silicon or Intel, with more systems to follow. After that mailo tells you when there is a new version and updates itself when you say so.
2. Look around: the sample mailbox needs no account.
3. Add your mail: any mailbox you can sign in to over IMAP with a password. Some providers want an app password in place of your usual one, others have you sign in with your browser.
4. Add the key of your AI service in Settings. Most services work, and you pay yours directly.

<sub>mailo is young and not notarized by Apple yet. The [install script](install.sh) is short, so read it first if you like. After an update macOS may ask for your Keychain password once. To build it yourself: install [Bun](https://bun.sh) and [Native Shell](https://nsh.dev), then `sh app/tools/package.sh out`.</sub>

## Privacy

Your mail and calendars are stored on your own computer, your passwords, sign-ins and key in its keychain. What the AI reads goes to the service you chose and to nobody else. Sender pictures are looked up on the sender's own site or a public picture service, which sees the domain, or for some addresses the account number.

## License

Free for personal use, study and research, and for schools, charities and public bodies, under [PolyForm Noncommercial](LICENSE). Commercial use needs a separate agreement: open an issue.

<div align="center">
  <br>
  <img src="assets/icon.png" alt="mailo" width="100">
  <p><sub>Developed by <a href="https://github.com/indexss"><strong>indexss</strong></a></sub></p>
</div>
