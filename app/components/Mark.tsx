import { createMotion, effect, Image, View } from "nsh";
import markIcon from "../icons/mark.svg";
import { accent } from "../state";

/** mailo's own sign, which stands for the assistant. It turns while the assistant works; who asked for less motion sees it stand still. */
export function Mark(props: { size: number; busy?: boolean; on?: boolean }) {
  const motion = createMotion();
  effect(() => {
    if (props.busy) void motion.play({ keyframes: { rotate: [0, 360] }, duration: 2400, easing: "linear", iterations: Infinity });
    else motion.reset();
  });
  return (
    <View style={{ width: props.size, height: props.size, ...motion.style }}>
      <Image src={markIcon} style={{ width: props.size, height: props.size, tintColor: props.on || props.busy ? accent() : undefined }} classList={{ "tint-foreground": !props.on && !props.busy }} />
    </View>
  );
}
