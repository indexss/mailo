import { openUrl, Scroll, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { accent, installed, keeps, lookForUpdate, update, updates } from "../state";
import { Button, Card, Line } from "./kit";
import { Rich } from "./Prose";

const PAGE = "https://github.com/indexss/mailo/releases/latest";

/** Which mailo this is, and the way to a newer one. Not there where mailo is brought up to date in another way. */
export function UpdateCard() {
  const at = () => update().at, fresh = () => update().fresh;
  const said = () => (at() === "looking" ? t("update_looking") : at() === "latest" ? t("update_latest") : at() === "there" ? t("update_there", { v: fresh()!.version }) : at() === "loading" ? t("update_loading", { n: update().part }) : at() === "restarting" ? t("update_restarting") : "");
  const busy = () => at() === "looking" || at() === "loading" || at() === "restarting";
  return (
    <If when={installed()}>
      <Card>
        <Line first label={`mailo ${installed()}`}>
          <Text testID="update-said" class="pr-3 text-[13px] text-muted-foreground">{said()}</Text>
          <If when={fresh() && at() !== "looking"} else={<Button id="update-check" label={t("update_check")} disabled={busy()} onPress={() => void lookForUpdate()} />}>
            <If when={fresh()?.canInstall} else={<Button id="update-page" primary label={t("update_page")} onPress={() => void openUrl(PAGE)} />}>
              <Button id="update-install" primary label={t("update_install")} disabled={busy()} onPress={() => void updates.install(fresh()!.version)} />
            </If>
          </If>
        </Line>
        <If when={fresh()?.notes}>
          <View testID="update-notes" class="mx-3.5 border-t border-border">
            <Scroll style={{ maxHeight: 190 }}><View class="py-2"><Rich text={fresh()!.notes!} /></View></Scroll>
          </View>
        </If>
      </Card>
      <If when={update().wrong}><View selectable class="px-3.5 pt-2"><Text testID="update-wrong" class="text-[12px] leading-[17px] text-warning">{update().wrong === "letters" ? t("letters_open") : t(`update_wrong_${update().wrong as "check" | "download" | "install" | "changed"}`, { v: fresh()?.version ?? "" })}</Text></View></If>
      <If when={fresh()}><Text class="px-3.5 pt-2 text-[12px] leading-[17px] text-muted-foreground">{fresh()!.canInstall ? t("update_note", keeps()) : t("update_note_page")}</Text></If>
      <If when={at() === "there"}><View class="flex-row px-3.5 pt-1.5"><Text role="button" testID="update-again" class="text-[12px]" style={{ color: accent() }} onPress={() => void lookForUpdate()}>{t("update_again")}</Text></View></If>
      <View class="h-5" />
    </If>
  );
}
