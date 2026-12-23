import { colorScheme, Image, keymap, effect, openUrl, platform, Scroll, signal, Text, untracked, View, WebView, type ImageAsset } from "nsh";
import { Menu, revealPath, titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import { ask } from "../core";
import archiveIcon from "../icons/archive.svg";
import backIcon from "../icons/back.svg";
import attachIcon from "../icons/attach.svg";
import forwardIcon from "../icons/forward.svg";
import inboxIcon from "../icons/inbox.svg";
import replyAllIcon from "../icons/reply-all.svg";
import replyIcon from "../icons/reply.svg";
import sparkle from "../icons/sparkle.svg";
import moreIcon from "../icons/more.svg";
import todoAdd from "../icons/todo-add.svg";
import starFill from "../icons/star-fill.svg";
import starIcon from "../icons/star.svg";
import tagIcon from "../icons/tag.svg";
import translateIcon from "../icons/translate.svg";
import trashIcon from "../icons/trash.svg";
import unreadIcon from "../icons/unread.svg";
import { accent, act, agentOpen, around, attempt, body, clock, current, day, digesting, explain, goBack, hasAi, labelsOf, loadImages, loadsPictures, makeTodo, makingTodo, peek, picked, pickedDrafts, pickedMails, place, say, settings, size, subject, todos, translate, translating, type Address, type Mail } from "../state";
import { Avatar } from "./Avatar";
import { Invitation } from "./Invitation";
import { answer, removeDrafts } from "./Compose";
import { beside, Button, glass, Group, IconButton } from "./kit";
import { Pill } from "./MailList";
import { labelItems, popMail } from "./menus";

// Mail is untrusted: no scripts, and nothing loads from the network, so opening a message tells its sender nothing.
const page = (html: string) =>
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width"><style>${colorScheme() === "dark" ? ":root{color-scheme:dark}body{background:#1e1e1e;color:#dedede}a{color:#6cb2ff}" : ":root{color-scheme:light}body{background:#fff;color:#222}"}body{margin:16px;font:14px/1.5 -apple-system,"Segoe UI",system-ui,sans-serif;overflow-wrap:break-word}img{max-width:100%}</style>${html.replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")}`;
const who = (l: Address[]) => l.map((a) => a.name || a.email).join("、");
/** Set where the system does not let web pages be shown (on Linux their sandbox may be forbidden): the words of a mail are shown then. */
const blind = signal(false);
let seen = platform.os !== "linux";
/** Nothing tells that a page is held back, but that it never begins to load. */
const watchPage = () => { if (!seen) setTimeout(() => { if (!seen) blind.set(true); }, 2500); };
const outside = (url?: string) => { if (url && /^(https?|mailto):/i.test(url)) void openUrl(url); };

/** Plain text with its web addresses as links. */
function Plain(props: { text: string }) {
  const parts = () => props.text.split(/(https?:\/\/[^\s<>"'，。；、（）]+)/);
  return (
    <Text class="max-w-[680px] text-[14px] leading-[22px] text-foreground">
      <Each of={parts()}>{(p, i) => <If when={i() % 2} else={<>{p()}</>}><Text style={{ color: accent() }} onPress={() => outside(p())}>{p()}</Text></If>}</Each>
    </Text>
  );
}

function Summary(props: { mail: Mail }) {
  const d = () => props.mail.digest;
  return (
    <View class="mt-3.5 mb-4 flex-row gap-2.5 rounded-[10px] bg-muted px-3 py-2.5" style={{ borderCurve: "continuous" }}>
      <Image src={sparkle} accessibilityLabel={t("summary")} style={{ width: 16, height: 16, marginTop: 2, tintColor: accent() }} />
      <View class="flex-1 gap-1" testID="summary">
        <If when={d()} else={<Text class="text-[13px] leading-[20px] text-muted-foreground">{digesting() === props.mail.id ? t("summarizing") : settings().ai.hasKey ? props.mail.snippet : t("no_ai")}</Text>}>
          <Each of={d()!.points}>
            {(p) => (
              <View class="flex-row gap-2">
                <View class="mt-[8px] h-1 w-1 rounded-full bg-muted-foreground" />
                <Text class="flex-1 text-[13px] leading-[20px] text-foreground">{p()}</Text>
              </View>
            )}
          </Each>
        </If>
      </View>
    </View>
  );
}

function Header(props: { mail: Mail }) {
  const m = () => props.mail;
  const save = (index: number) => attempt(ask("saveAttachment", { id: m().id, index }).then(({ path }) => { say(t("saved_to")); return revealPath(path); }));
  const invite = () => (body()?.id === m().id ? body()!.body.invite : undefined);
  /** The calendar file of an invitation is what stands above already. */
  const files = () => m().attachments.map((file, at) => ({ file, at })).filter((f) => !m().invites || !/^(text\/calendar|application\/ics)$/i.test(f.file.type));
  const loading = signal(false);
  const showImages = async () => {
    loading.set(true);
    try { await loadImages(m()); } catch (e) { say(explain(e)); } finally { loading.set(false); }
  };
  return (
    <View selectable class="px-8 pt-1">
      <View class="flex-row items-center gap-3 border-b border-border pb-3.5">
        <Avatar of={m().avatar} size={40} />
        <View class="flex-1">
          <View class="flex-row items-baseline gap-2">
            <Text class="shrink-0 text-[13px] font-semibold text-foreground">{m().from.name}</Text>
            <Text class="flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{m().from.email}</Text>
          </View>
          <Text class="text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{t("to_line", { who: who(m().to) || m().account })}{m().cc.length ? `    ${t("cc_line", { who: who(m().cc) })}` : ""}</Text>
          <If when={m().verified === false}><Text class="text-[12px] text-warning">{t("unverified")}</Text></If>
        </View>
        <Text class="self-start text-[12px] text-muted-foreground">{`${day(new Date(m().date))} ${clock(new Date(m().date))}`}</Text>
      </View>
      <Text class="pt-4 text-[22px] leading-[28px] font-bold text-foreground">{subject(m())}</Text>
      <If when={m().digest && m().digest!.subject !== m().subject}><Text class="pt-0.5 text-[13px] text-muted-foreground">{m().subject}</Text></If>
      <If when={labelsOf(m()).length}><View class="flex-row flex-wrap gap-1.5 pt-2"><Each of={labelsOf(m())}>{(l) => <Pill name={l().name} color={l().color} />}</Each></View></If>
      <If when={invite()}><Invitation of={invite()!} around={around()?.id === m().id ? around()!.day : null} /></If>
      <Summary mail={m()} />
      <If when={files().length}>
        <View class="flex-row flex-wrap gap-2 pb-4">
          <Each of={files()}>
            {(f) => { const a = () => f().file, i = () => f().at; return (
              <View role="button" testID={`attachment-${i()}`} onPress={() => save(i())} class="h-8 max-w-[280px] flex-row items-center gap-1.5 rounded-lg border border-border px-2.5 hover:bg-muted">
                <Image src={attachIcon} class="tint-muted-foreground" style={{ width: 14, height: 14 }} />
                <Text class="shrink text-[12px] text-foreground" style={{ numberOfLines: 1 }}>{a().name}</Text>
                <Text class="text-[11px] text-muted-foreground">{size(a().size)}</Text>
              </View>
            ); }}
          </Each>
        </View>
      </If>
      <If when={body()?.id === m().id && body()!.body.remoteImages && (loading() || !loadsPictures(m()))}>
        <View class="mb-3 flex-row items-center gap-3">
          <Text class="shrink text-[12px] text-muted-foreground">{t("images_blocked")}</Text>
          <Text role="button" testID="load-images" class="text-[12px]" style={{ color: accent() }} onPress={() => void showImages()}>{t(loading() ? "loading" : "load_images")}</Text>
        </View>
      </If>
    </View>
  );
}

function Tools(props: { mail: Mail }) {
  const m = () => props.mail;
  const width = signal(1000);
  /** What does not fit goes into one menu, the same as a right click gives. */
  const narrow = () => width() - (agentOpen() ? 0 : titleBar().right) < (peek() ? 640 : 520) - (glass ? 0 : 90);
  const kept = () => todos().some((x) => x.mail === m().id && !x.done);
  const foreign = () => body()?.id === m().id && body()!.body.foreign;
  return (
    <View desktop={{ windowDrag: true }} onLayout={(e) => width.set(e.bounds.size.width)} class="h-[52px] flex-row items-center gap-2.5 px-4" style={beside(!agentOpen())}>
      <If when={peek()}><Button id="back" icon={backIcon} label={t("back_to", { p: t(place().page as "triage") })} onPress={goBack} /></If>
      <View class="flex-1" />
      <Group>
        <If when={foreign()}><IconButton id="translate" icon={translateIcon} on={body()!.body.translated} label={t(translating() === m().id ? "translating" : body()!.body.translated ? "see_original" : "translate_mail")} disabled={translating() === m().id} onPress={() => void translate(m())} /></If>
        <IconButton id="make-todo" icon={todoAdd} on={kept()} label={t(makingTodo() === m().id ? "making_todo" : "make_todo")} disabled={makingTodo() === m().id || (!kept() && !hasAi())} onPress={() => void makeTodo(m())} />
      </Group>
      <Group>
        <If when={m().folder !== "archive" && m().folder !== "sent"}><IconButton id="archive" icon={archiveIcon} label={t("do_archive")} onPress={() => act([m()], "archive")} /></If>
        <If when={m().folder !== "inbox" && m().folder !== "sent"}><IconButton id="to-inbox" icon={inboxIcon} label={t("to_inbox")} onPress={() => act([m()], "inbox")} /></If>
        <If when={m().folder !== "trash"}><IconButton id="trash" icon={trashIcon} label={t("do_trash")} onPress={() => act([m()], "trash")} /></If>
      </Group>
      <Group>
        <IconButton id="star" icon={m().starred ? starFill : starIcon} on={m().starred} label={t(m().starred ? "unstar" : "star")} onPress={() => act([m()], m().starred ? "unstar" : "star")} />
        <If when={!narrow()}><IconButton id="unread" icon={unreadIcon} on={m().unread} label={t(m().unread ? "mark_read" : "mark_unread")} onPress={() => act([m()], m().unread ? "read" : "unread")} />
        <IconButton id="tag" icon={tagIcon} label={t("add_label")} onPress={() => void Menu.popup(labelItems([m()]))} /></If>
      </Group>
      <Group>
        <IconButton id="reply" icon={replyIcon} label={t("reply")} onPress={() => void answer(m(), "reply")} />
        <If when={!narrow()} else={<IconButton id="more" icon={moreIcon} label={t("more")} onPress={() => popMail([m()])} />}><IconButton id="reply-all" icon={replyAllIcon} label={t("reply_all")} onPress={() => void answer(m(), "all")} />
        <IconButton id="forward" icon={forwardIcon} label={t("forward")} onPress={() => void answer(m(), "forward")} /></If>
      </Group>
    </View>
  );
}

/** Several picked in the list: what can be done with all of them. */
function Several() {
  const ms = () => pickedMails(), ds = () => pickedDrafts();
  const one = (id: string, icon: ImageAsset, label: string, onPress: () => void) => <IconButton id={id} icon={icon} label={label} onPress={onPress} />;
  return (
    <View class="flex-1">
      <View desktop={{ windowDrag: true }} class="h-[52px]" />
      <View testID="several" class="flex-1 items-center justify-center gap-4 pb-[52px]">
        <Text class="text-[17px] font-semibold text-foreground">{ds().length ? t("picked_drafts", { n: ds().length }) : t("picked", { n: ms().length })}</Text>
        <If when={!ds().length} else={<Button id="several-delete" icon={trashIcon} label={t("do_trash")} onPress={() => removeDrafts(ds())} />}>
          <View class="flex-row gap-2.5">
            <Group>
              <If when={ms().some((m) => m.folder !== "archive" && m.folder !== "sent")}>{one("several-archive", archiveIcon, t("do_archive"), () => act(ms().filter((m) => m.folder !== "sent"), "archive"))}</If>
              <If when={ms().some((m) => m.folder !== "inbox" && m.folder !== "sent")}>{one("several-inbox", inboxIcon, t("to_inbox"), () => act(ms().filter((m) => m.folder !== "sent"), "inbox"))}</If>
              <If when={ms().some((m) => m.folder !== "trash")}>{one("several-delete", trashIcon, t("do_trash"), () => act(ms(), "trash"))}</If>
            </Group>
            <Group>
              {one("several-star", starIcon, t(ms()[0]?.starred ? "unstar" : "star"), () => act(ms(), ms()[0]?.starred ? "unstar" : "star"))}
              {one("several-read", unreadIcon, t(ms().some((m) => m.unread) ? "mark_read" : "mark_unread"), () => act(ms(), ms().some((m) => m.unread) ? "read" : "unread"))}
              {one("several-tag", tagIcon, t("add_label"), () => void Menu.popup(labelItems(ms())))}
              {one("several-more", moreIcon, t("more"), () => popMail(ms()))}
            </Group>
          </View>
        </If>
        <Text role="button" testID="several-none" class="text-[12px]" style={{ color: accent() }} onPress={() => picked.set(new Set())}>{t("select_none")}</Text>
      </View>
    </View>
  );
}

export function Reader() {
  return <If when={!peek() && (pickedMails().length > 1 || pickedDrafts().length > 0)} else={<Single />}><Several /></If>;
}
function Single() {
  effect(() => (peek() ? keymap.bind({ escape: goBack }, { when: "notEditing" }) : undefined));
  const content = () => { const b = body(); return b && b.id === current()?.id ? b.body : null; };
  effect(() => { if (content()?.html && !blind()) untracked(watchPage); });
  return (
    <If
      when={current()}
      else={
        <View class="flex-1">
          <View desktop={{ windowDrag: true }} class="h-[52px]" />
          <View class="flex-1 items-center justify-center pb-[52px]"><Text class="text-[15px] text-tertiary">{t("nothing_open")}</Text></View>
        </View>
      }
    >
      <View class="flex-1">
        <Tools mail={current()!} />
        <If
          when={content()?.html && !blind()}
          else={
            <Scroll style={{ flex: 1 }}>
              <Header mail={current()!} />
              <If when={content()?.html}><Text testID="words-only" class="px-8 pb-3 text-[12px] text-muted-foreground">{t("words_only")}</Text></If>
              <View selectable class="px-8 pb-8"><Plain text={content() ? content()!.text || t("no_text") : t("loading")} /></View>
            </Scroll>
          }
        >
          <Header mail={current()!} />
          <View class="mx-8 mb-6 min-h-[160px] flex-1 overflow-hidden rounded-[10px] bg-background">
            <WebView testID="html-mail" html={page(content()!.html!)} javaScriptEnabled={false} incognito allowNavigation={[]} onLoadStart={() => { seen = true; }} onLoad={() => { seen = true; }} onError={(e) => outside((e as { url?: string }).url)} style={{ flex: 1 }} />
          </View>
        </If>
      </View>
    </If>
  );
}
