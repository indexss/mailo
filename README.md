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

*Nietzsche wanted to say in ten sentences what others say in a book.* mailo takes three: a clear title and a few points, in your language, with the original right below.

<img src="assets/summary.png" alt="A German letter, summed up in three English points">

### Assistant

*Socrates complained that writing, when you question it, only repeats itself.* Now your mail answers. Ask it anything, or say what you want done: you see the changes first, and you decide.

<img src="assets/assistant.png" alt="The assistant lists promotions to delete and waits for a yes">

### Suggestions

*For Nietzsche, forgetting is a strength, the doorkeeper of a quiet mind.* mailo shows who waits for your answer, and what you may let go to the archive.

<img src="assets/suggestions.png" alt="Mail to answer, ideas, and mail that can be archived">

### Smart labels

*Socrates asked for a definition, then tried it on examples.* So does a label: describe it in your own words, and it learns from what you move in and out.

<img src="assets/labels.png" alt="A new label called Travel, described in one sentence">

## Begin

1. Run the line above. mailo is out first on macOS 14 and newer, Apple silicon or Intel, with more systems to follow. The same line updates it.
2. Look around: the sample mailbox needs no account.
3. Add your mail: Gmail, QQ, NetEase, or anything with IMAP. Gmail wants an [app password](https://myaccount.google.com/apppasswords).
4. Add an AI key in Settings: Claude, or any service that speaks OpenAI's format. You pay that service directly.

## Privacy

Your mail is stored on your own computer, your passwords and key in its keychain. What the AI reads goes to the service you chose and to nobody else. Sender pictures are looked up by domain, from the sender's site or Google's icon service, and by number for QQ addresses.

## License

Free for personal use, study and research, and for schools, charities and public bodies, under [PolyForm Noncommercial](LICENSE). Commercial use needs a separate agreement: open an issue.

<sub>mailo is young and not notarized by Apple yet. The [install script](install.sh) is short, so read it first if you like. After an update macOS may ask for your Keychain password once. To build it yourself: install [Bun](https://bun.sh) and [Native Shell](https://nsh.dev), then `sh app/tools/package.sh out`.</sub>
