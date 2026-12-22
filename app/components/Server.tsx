import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { ask, sample } from "../core";
import { explain, letters, lineError, moving, restart, server } from "../state";
import { Button, Card, Field, Line, task } from "./kit";

const Say = (props: { children: string }) => <Text class="px-3.5 pt-2 text-[12px] leading-[17px] text-muted-foreground">{props.children}</Text>;
/** What is wrong with the line, in a few words. */
export const lineState = () => { const { state, reason } = server(); return state === "refused" ? lineError(reason) : t(state === "connected" ? "server_on" : "server_wait"); };

/** Where mailo runs: on this computer, or on a server that several computers look at. */
export function ServerPage() {
  const link = signal(""), sure = signal(false), work = task();
  const found = signal<{ address: string; accounts: number; bare: boolean; here: number } | null>(null);
  const look = () => { if (link().trim()) void work.run(async () => { found.set(null); found.set(await ask("tryServer", { link: link() })); }, explain); };
  const free = () => { if (letters()) throw new Error(t("letters_open")); };
  const use = (bring: boolean) => void work.run(async () => {
    free();
    // While its mail was copied the program here stood still: it starts anew either way.
    moving.set(true);
    try { await ask("useServer", { link: link(), bring }); link.set(""); found.set(null); } finally { restart(); moving.set(false); }
  }, explain);
  const leave = async () => {
    free();
    moving.set(true);
    try { await ask("leaveServer", {}); sure.set(false); restart(); } finally { moving.set(false); }
  };
  return (
    <If when={server().address} else={
      <View>
        <Card>
          <Line first label={t("server_link")}>
            <View class="flex-1 flex-row items-center gap-2 py-1.5">
              <Field id="server-link" value={link()} hint="mailo://100.…" onChange={(v) => { link.set(v); found.set(null); work.error.set(null); }} onSubmit={look} />
              <Button id="server-look" label={t(work.busy() && !found() ? "server_wait" : "server_connect")} disabled={work.busy() || !link().trim() || !!sample()} onPress={look} />
            </View>
          </Line>
        </Card>
        <If when={found()} else={<Say>{t(sample() ? "server_sample" : "server_note")}</Say>}>
          {(f) => (
            <View class="px-3.5 pt-3" testID="server-found">
              <Text class="text-[13px] leading-[19px] text-foreground">{f().accounts ? t("server_has", { n: f().accounts }) : t(!f().bare ? "server_used" : f().here ? "server_empty" : "server_empty_new")}</Text>
              <View class="flex-row gap-2 pt-3">
                <If when={f().bare && f().here}><Button id="server-bring" primary label={t(work.busy() ? "server_moving" : "server_bring", { n: f().here })} disabled={work.busy()} onPress={() => use(true)} /></If>
                <Button id="server-use" primary={!f().bare || !f().here} label={t(!f().bare || !f().here ? "server_use" : "server_fresh")} disabled={work.busy()} onPress={() => use(false)} />
              </View>
              <Text class="pt-2.5 text-[12px] leading-[17px] text-muted-foreground">{t(!f().bare ? "server_theirs" : "server_stays")}</Text>
            </View>
          )}
        </If>
        <If when={work.error()}><View selectable class="px-3.5 pt-2"><Text testID="server-error" class="text-[12px] text-warning">{work.error()}</Text></View></If>
      </View>
    }>
      <Card>
        <Line first label={t("server")}><Text class="text-[13px] text-foreground" style={{ numberOfLines: 1 }}>{server().address}</Text></Line>
        <Line label={t("server_line")}><Text testID="server-state" class="text-[13px]" classList={{ "text-muted-foreground": server().state !== "refused", "text-warning": server().state === "refused" }}>{lineState()}</Text></Line>
      </Card>
      <View class="flex-row items-center gap-2 px-3.5 pt-3">
        <If when={sure()} else={<Button id="server-leave" label={t("server_leave")} onPress={() => sure.set(true)} />}>
          <Button id="server-stay" label={t("cancel")} onPress={() => sure.set(false)} />
          <Button id="server-sure" danger label={t("server_leave")} onPress={() => void work.run(leave, explain)} />
        </If>
      </View>
      <Say>{t("server_leave_note")}</Say>
      <If when={work.error()}><Text class="px-3.5 pt-2 text-[12px] text-warning">{work.error()}</Text></If>
    </If>
  );
}
