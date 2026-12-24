import { effect, mount, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { t } from "nsh/i18n";
import { openSettings } from "../../components/Settings";
import { accounts } from "../../state";

// The settings of the sample mailboxes as if they were real ones: one server pushes, the other is asked every minute. The window is as narrow as it goes.
const line = (push: boolean, s: string) => `${t(push ? "pushed" : "polled")}  ${t("delay", { s })}`;
effect(() => { const l = accounts(); if (l.some((a) => a.push === null)) accounts.set(l.map((a, i) => ({ ...a, push: i === 0, delay: i === 0 ? 1200 : 45_000 }))); });
openSettings("accounts");
Window.get("settings")!.setBounds({ size: { width: 520 } });
// The same lines with all the room they want.
mount(() => (
  <View style={{ width: 600, height: 200, alignItems: "flex-start" }}>
    <Text testID="whole-0" class="text-[11px]">{line(true, "1.2")}</Text>
    <Text testID="whole-1" class="text-[11px]">{line(false, "45.0")}</Text>
  </View>
));
