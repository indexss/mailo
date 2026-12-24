import type { Todo } from "./core/types";

/** Of all to-dos the one a mail shows: the open one, or else the one last dealt with there (`last`), or the newest that was done. */
export function shownOf(list: readonly Todo[], mail: number, last: number | null): Todo | undefined {
  const l = list.filter((x) => x.mail === mail);
  return l.find((x) => !x.done) ?? l.find((x) => x.id === last) ?? l[0];
}
