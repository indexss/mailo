import { colorScheme, Image, Text, View } from "nsh";
import { picture, type Mail } from "../state";

/** A sender's picture, or their initials on a color of their own; people writing from an organisation carry its logo. */
export function Avatar(props: { of: Mail["avatar"]; size: number }) {
  const dark = () => colorScheme() === "dark";
  const box = () => ({ width: props.size, height: props.size, borderRadius: props.size / 2 });
  const small = () => props.size < 30;
  const badge = () => Math.round(props.size * (small() ? 0.58 : 0.44));
  const image = () => picture(props.of.picture);
  const logo = () => picture(props.of.badge);
  return (
    <View class="shrink-0" style={{ width: props.size, height: props.size }} accessibilityElementsHidden>
      <View
        class="items-center justify-center overflow-hidden"
        style={{ ...box(), backgroundColor: image() ? "#ffffff" : `hsl(${props.of.hue}, ${dark() ? "34%, 38%" : "48%, 58%"})` }}
      >
        <If when={image()} else={<Text class="font-medium text-white" style={{ fontSize: Math.round(props.size * (small() ? 0.52 : 0.38)), ...(props.size < 20 ? { width: props.size, height: props.size, lineHeight: props.size, textAlign: "center" as const } : {}) }}>{small() ? [...props.of.initials][0] : props.of.initials}</Text>}>
          <Image src={image()!} style={{ width: props.size, height: props.size }} />
        </If>
      </View>
      <If when={image()}>
        <View class="absolute inset-0" style={{ borderRadius: props.size / 2, boxShadow: "inset 0 0 0 0.5px rgba(0,0,0,0.18)" }} />
      </If>
      <If when={logo() && props.size >= 20}>
        <View class="absolute items-center justify-center rounded-full bg-white" style={{ right: -3, bottom: -3, width: badge(), height: badge(), boxShadow: "0 0 0 0.5px rgba(0,0,0,0.25)" }}>
          <Image src={logo()!} style={{ width: badge() - (small() ? 2 : 3), height: badge() - (small() ? 2 : 3), borderRadius: badge() / 2 }} />
        </View>
      </If>
    </View>
  );
}
