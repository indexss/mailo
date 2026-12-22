import { Image, signal, Text, untracked, View } from "nsh";
import { ColorArea, ColorEyeDropper, ColorField, ColorPicker, ColorSlider, ColorSwatch } from "nsh/base";
import { t } from "nsh/i18n";
import dropper from "../icons/dropper.svg";
import { accent } from "../state";

export const PALETTE = ["#ff453a", "#ff6482", "#ff2d92", "#bf5af2", "#8e5cf7", "#5e5ce6", "#0a84ff", "#32ade6", "#30b0c7", "#00a99d", "#34c759", "#7ac142", "#a8a800", "#ffcc00", "#ff9f0a", "#ff7a1a", "#a2845e", "#c98a6b", "#8e8e93", "#64748b"];
// In this order new things get their color, so that neighbors look different.
const ORDER = [6, 14, 10, 3, 0, 8, 13, 2, 16, 5, 11, 15, 9, 1, 18, 4, 7, 12, 17, 19];
/** The first color nobody has yet. */
export const freeColor = (taken: string[]) => ORDER.map((i) => PALETTE[i]).find((c) => !taken.includes(c)) ?? PALETTE[ORDER[taken.length % ORDER.length]];

const thumb = "rounded-full border-2 border-white shadow";
/** Twenty colors to press, and any other from the color area, by its RGB numbers or from the screen. `onPick` hears the color chosen, not every one passed on the way. */
export function Colors(props: { value: string; onPick: (color: string) => void }) {
  const now = signal(untracked(() => props.value));
  const free = signal(untracked(() => !PALETTE.includes(props.value)));
  const pick = (c: string) => { now.set(c); props.onPick(c); };
  return (
    <ColorPicker value={now()} format="hex" onChange={({ formatted }) => now.set(formatted)} onChangeEnd={({ formatted }) => pick(formatted)} class="py-2.5">
      <View class="flex-row flex-wrap gap-2" style={{ maxWidth: 292 }}>
        <Each of={PALETTE}>
          {(c) => <View role="radio" testID={`color-${c()}`} accessibilityLabel={c()} accessibilityState={{ checked: now() === c() }} onPress={() => pick(c())} class="h-[22px] w-[22px] rounded-full" style={{ backgroundColor: c(), boxShadow: now() === c() ? `0 0 0 2.5px ${accent()}80` : undefined }} />}
        </Each>
      </View>
      <View class="flex-row items-center gap-2 pt-3">
        <ColorSwatch class="h-[22px] w-[22px] rounded-md" />
        <Text role="button" testID="color-custom" class="text-[12px]" style={{ color: accent() }} onPress={() => free.set(!free())}>{t("custom_color")}</Text>
      </View>
      <If when={free()}>
        <View class="gap-2.5 pt-3">
          <ColorArea accessibilityLabel={t("custom_color")} class="h-[130px]" panelClass="rounded-lg" thumbClass={`size-[18px] ${thumb}`} fillThumb />
          <ColorSlider colorSpace="hsb" channel="hue" accessibilityLabel={t("hue")} class="h-[18px] justify-center" trackClass="h-[12px] rounded-full" thumbClass={`size-[18px] ${thumb}`} fillThumb />
          <View class="flex-row items-center gap-2">
            <Each of={["red", "green", "blue"] as const}>
              {(c) => (
                <View class="flex-1 flex-row items-center gap-1">
                  <Text class="text-[12px] text-muted-foreground">{c()[0].toUpperCase()}</Text>
                  <ColorField colorSpace="rgb" channel={c()} accessibilityLabel={c()} class="h-[26px] flex-1 rounded-lg border border-border bg-field px-2 text-[12px] text-foreground" />
                </View>
              )}
            </Each>
            <ColorField format="hex" accessibilityLabel="HEX" class="h-[26px] w-[78px] rounded-lg border border-border bg-field px-2 text-[12px] text-foreground" />
            <ColorEyeDropper accessibilityLabel={t("eyedropper")} class="h-[26px] w-[26px] items-center justify-center rounded-lg hover:bg-muted"><Image src={dropper} class="tint-foreground" style={{ width: 16, height: 16 }} /></ColorEyeDropper>
          </View>
        </View>
      </If>
    </ColorPicker>
  );
}
