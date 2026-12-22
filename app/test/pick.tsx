import { mount, View } from "nsh";
import { MailList } from "../components/MailList";
import { mails, total, type Mail } from "../state";

// The mail list on its own, with mail made up for it. No core runs behind it.
const mail = (id: number): Mail => ({ id, account: "a@example.com", folder: "inbox", from: { name: `S${id}`, email: `s${id}@example.com` }, to: [], cc: [], subject: `M${id}`, snippet: "", date: 1e12 - id, unread: false, starred: false, verified: true, attachments: [], digest: null, labels: [], avatar: { initials: "S", hue: 0 } });
mails.set([1, 2, 3, 4, 5, 6].map(mail));
total.set(6);
mount(() => <View style={{ width: 340, height: 700 }}><MailList /></View>);
