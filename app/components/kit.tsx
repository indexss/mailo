import { effect, Image, platform, signal, Text, View, type ImageAsset, type JSX } from "nsh";
import { Checkbox, Input, Tooltip } from "nsh/base";
import { titleBar } from "nsh/desktop";
import check from "../icons/check.svg";
import { accent } from "../state";

export const tip = (label: string) => (
  <Tooltip placement="bottom" class="rounded-md border border-border bg-popover px-2 py-1">
    <Text class="text-[11px] text-foreground">{label}</Text>
  </Tooltip>
);

/** On the Mac. */
export const glass = platform.os === "macos";
/** Room at the right end of the window's top row, where Ubuntu and Windows put the window's buttons. `last`: whether the row reaches that far. */
export const beside = (last = true, bar = titleBar()) => ({ paddingRight: last && bar.right ? bar.right + 8 : undefined });

/** A toolbar's button: a symbol that says what it does when pointed at. */
export function IconButton(props: { icon: ImageAsset; label: string; id: string; onPress: () => void; on?: boolean; disabled?: boolean; size?: number }) {
  return (
    <View
      role="button"
      testID={props.id}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled, selected: !!props.on }}
      tooltip={tip(props.label)}
      desktop={{ windowDrag: false }}
      onPress={() => { if (!props.disabled) props.onPress(); }}
      class="items-center justify-center rounded-lg hover:bg-muted active:bg-black/10 dark:active:bg-white/15"
      classList={{ "opacity-35": !!props.disabled }}
      style={{ width: props.size ?? 34, height: props.size ? props.size : 30 }}
    >
      <Image src={props.icon} style={{ width: 18, height: 18, tintColor: props.on ? accent() : undefined }} classList={{ "tint-foreground": !props.on }} />
    </View>
  );
}
/** Buttons that belong together, on one piece of glass. Only the Mac has the glass; elsewhere they stand closer. */
export const Group = (props: { children: JSX.Element }) => (
  <View desktop={{ windowDrag: false }} class="h-9 flex-row items-center rounded-full" classList={{ "px-1.5": glass }} style={{ glassEffect: "regular interactive" }}>{props.children}</View>
);

export function Button(props: { label: string; id: string; onPress: () => void; primary?: boolean; /** The one to press, where there are many. */ tinted?: boolean; danger?: boolean; disabled?: boolean; icon?: ImageAsset }) {
  return (
    <View
      role="button"
      testID={props.id}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      desktop={{ windowDrag: false }}
      onPress={() => { if (!props.disabled) props.onPress(); }}
      class="h-7 flex-row items-center justify-center gap-1.5 rounded-full px-3.5 active:opacity-70"
      classList={{ "bg-control": !props.primary && !props.tinted, "opacity-40": !!props.disabled }}
      style={{ backgroundColor: props.primary ? accent() : props.tinted ? `${accent().slice(0, 7)}1f` : undefined }}
    >
      <If when={props.icon}><Image src={props.icon!} style={{ width: 15, height: 15, tintColor: props.primary ? "#ffffff" : props.tinted ? accent() : undefined }} classList={{ "tint-foreground": !props.primary && !props.tinted }} /></If>
      <Text class="text-[13px]" classList={{ "text-white font-medium": props.primary, "font-medium": !!props.tinted, "text-foreground": !props.primary && !props.danger && !props.tinted, "text-warning": !!props.danger }} style={{ numberOfLines: 1, color: props.tinted ? accent() : undefined }}>{props.label}</Text>
    </View>
  );
}

/** One of a few things to look at: a mailbox, a part of the inbox. */
export function Chip(props: { id: string; label: string; color?: string; count?: number; on: boolean; many?: boolean; onPress: () => void; onDrop?: (value: unknown) => void; canDrop?: (value: unknown) => boolean }) {
  return (
    <View role={props.many ? "checkbox" : "radio"} testID={props.id} accessibilityState={{ checked: props.on }} desktop={{ windowDrag: false }} onPress={() => props.onPress()} canDrop={props.canDrop} onDrop={props.onDrop ? (e) => props.onDrop!(e.value) : undefined} class="h-[24px] flex-row items-center gap-1.5 rounded-full px-2.5 data-drag-over:bg-control" classList={{ "bg-control": props.on, "hover:bg-muted": !props.on }}>
      <If when={props.color}><View class="h-2 w-2 rounded-full" style={{ backgroundColor: props.color, opacity: props.on ? 1 : 0.55 }} /></If>
      <Text class="text-[12px]" classList={{ "text-foreground": props.on, "text-muted-foreground": !props.on }} style={{ numberOfLines: 1 }}>{props.label}</Text>
      <If when={props.count}><Text class="text-[11px] text-muted-foreground tabular-nums">{props.count}</Text></If>
    </View>
  );
}

export function Tick(props: { id: string; on: boolean; tinted?: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <Checkbox
      testID={props.id}
      checked={props.on}
      accessibilityLabel={props.label}
      onChange={({ checked }) => props.onChange(checked)}
      class="flex-row pt-px"
      indicatorClass="size-[18px] items-center justify-center rounded-[5px] border border-tertiary"
      indicatorStyle={{ backgroundColor: props.on ? accent() : undefined, borderColor: props.on || props.tinted ? accent() : undefined }}
      indicator={<If when={props.on}><Image src={check} style={{ width: 14, height: 14, tintColor: "#ffffff" }} /></If>}
    />
  );
}

export const Card = (props: { children: JSX.Element }) => <View class="rounded-xl bg-card" style={{ borderCurve: "continuous" }}>{props.children}</View>;
export function Line(props: { label: string; mark?: JSX.Element; first?: boolean; children: JSX.Element }) {
  return (
    <View class="mx-3.5 min-h-11 flex-row items-center gap-3" classList={{ "border-t border-border": !props.first }}>
      {props.mark}
      <Text class="text-[13px] text-foreground" style={{ minWidth: glass ? 86 : 100 }}>{props.label}</Text>
      <View class="flex-1 flex-row items-center justify-end">{props.children}</View>
    </View>
  );
}
export function Choice<T>(props: { id: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <View class="flex-row rounded-full bg-muted p-0.5" desktop={{ windowDrag: false }}>
      <Each of={props.options}>
        {(o) => (
          <View
            role="radio"
            testID={`${props.id}-${o().value}`}
            accessibilityState={{ checked: props.value === o().value }}
            onPress={() => props.onChange(o().value)}
            class="rounded-full px-3 py-[3px]"
            style={{ backgroundColor: props.value === o().value ? accent() : "transparent" }}
          >
            <Text class="text-[12px]" classList={{ "text-white": props.value === o().value, "text-foreground": props.value !== o().value }}>{o().label}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}
export function Field(props: { id: string; value: string; onChange: (v: string) => void; hint?: string; secret?: boolean; lines?: number; onSubmit?: () => void; focus?: boolean; most?: number }) {
  return (
    <Input
      maxLength={props.most}
      testID={props.id}
      value={props.value}
      placeholder={props.hint}
      masked={!!props.secret}
      multiline={!!props.lines}
      autoFocus={!!props.focus}
      autoCorrect={false}
      autoCapitalize="none"
      onChange={({ value }) => props.onChange(value)}
      onSubmit={() => props.onSubmit?.()}
      class="flex-1 rounded-lg border border-border bg-field px-2.5 py-1.5 text-[13px] text-foreground placeholder:text-tertiary"
      style={{ height: props.lines ? props.lines * 18 + 14 : 30 }}
    />
  );
}

/** Runs something that takes time: whether it is running, and what went wrong. */
export function task() {
  const busy = signal(false);
  const error = signal<string | null>(null);
  return { busy, error, async run(work: () => Promise<void>, explain: (e: unknown) => string) {
    if (busy()) return;
    busy.set(true);
    error.set(null);
    try { await work(); } catch (e) { error.set(explain(e)); } finally { busy.set(false); }
  } };
}
export const later = (f: () => void) => effect(() => { const id = setTimeout(f, 0); return () => clearTimeout(id); });
