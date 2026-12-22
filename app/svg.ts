/**
 * Companies draw their logos for browsers. What the window cannot read in an SVG goes: wide colors become plain ones, and rules
 * for dark pages are dropped, since a picture always lies on white.
 */
export function tidy(uri: string): string {
  if (!uri.startsWith("data:image/svg")) return uri;
  const at = uri.indexOf(",") + 1;
  const coded = uri.slice(0, at).includes(";base64");
  try {
    const svg = coded ? atob(uri.slice(at)) : decodeURIComponent(uri.slice(at));
    if (!/@media|color\(/.test(svg)) return uri;
    const clean = svg
      .replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
      // The plain color browsers fall back on is usually written right before the wide one.
      .replace(/([\w-]+)(\s*:[^;"'{}]+);\s*\1\s*:\s*color\([^)]*\)/g, "$1$2")
      .replace(/color\(\s*[\w-]+\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)[^)]*\)/g, (_, ...c) => `rgb(${c.slice(0, 3).map((v) => Math.round(Math.min(1, Number(v)) * 255)).join(",")})`);
    return uri.slice(0, at) + (coded ? btoa(clean) : encodeURIComponent(clean));
  } catch { return uri; }
}
