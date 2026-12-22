/** A mail named in a text: `[[id|words]]`. Inside a table the bar may have a stroke before it. */
const LINK = /\[\[(\d+)\\?\|([^\]]*)\]\]/g;
/** Every link of a text, written in the one plain way, or changed by `to`. */
export const relink = (text: string, to = (id: number, words: string) => `[[${id}|${words}]]`) => text.replace(LINK, (_, id, words) => to(Number(id), words));
export const linked = (text: string) => [...text.matchAll(LINK)].map((m) => Number(m[1]));
