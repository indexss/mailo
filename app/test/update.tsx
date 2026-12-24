import { Storage } from "nsh";
import "../App";
import { attended, installed, letters, say, updates } from "../state";

// The whole app as the public one is, with a newer mailo waiting. Nothing is fetched or replaced: what would do so only notes that it was asked.
const notes = "Calendars can be changed now.\n\n## New\n\n- **Move an event** by dragging it to another hour.\n- mailo updates itself: look in Settings, General.\n\n## Fixed\n\n- Long invitations open whole.";
const did: string[] = [];
const note = (what: string) => { did.push(what); void Storage.setItem("did", did.join()); };
/** What each look finds, one after the other; the last one stays. */
let finds = (await Storage.getItem("newer")) ? ["", "0.4.0", "0.4.1"] : ["", "0.4.0"];
updates.source = {
  async check() { note("check"); const version = finds.length > 1 ? finds.shift()! : finds[0]; if (!version) throw new Error("offline"); return { version, notes, canInstall: true }; },
  async download(heard) { note("download"); heard({ received: 45, total: 100 }); await new Promise((r) => setTimeout(r, 1500)); },
  async install() { note("install"); await new Promise(() => {}); },
};
installed.set("0.3.0");
if (await Storage.getItem("writing")) letters.set(1);
// As the look of every day, which nobody asked for. `undo`: just after something that can be taken back.
const daily = await Storage.getItem("daily");
if (daily) {
  finds = ["0.4.0"];
  attended.now = () => true;
  setTimeout(() => { if (daily === "undo") say("草稿已删除", () => note("undo")); void updates.look(true); }, 1000);
}
// A card of the assistant from before, answered only now.
if (await Storage.getItem("card")) { finds = ["0.4.1"]; setTimeout(() => void updates.install("0.4.0"), 1000); }
