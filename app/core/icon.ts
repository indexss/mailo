// Website icons come as ICO files holding PNG pictures or plain bitmaps. The interface draws PNG only.
import { crc32, deflateSync } from "node:zlib";

function png(size: number, rgba: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

function bitmap(b: Buffer): Buffer | null {
  const header = b.readUInt32LE(0), size = b.readInt32LE(4), bits = b.readUInt16LE(14);
  if (size < 1 || size > 512 || b.readUInt32LE(16) !== 0 || ![1, 4, 8, 24, 32].includes(bits)) return null;
  const colors = bits <= 8 ? b.readUInt32LE(32) || 1 << bits : 0;
  const pixels = header + colors * 4;
  const row = Math.ceil((size * bits) / 32) * 4, maskRow = Math.ceil(size / 32) * 4;
  const mask = pixels + row * size;
  if (mask > b.length) return null;
  const out = Buffer.alloc(size * size * 4);
  let solid = false;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = pixels + (size - 1 - y) * row, to = (y * size + x) * 4;
    let at: number;
    if (bits <= 8) at = header + 4 * ((b[from + ((x * bits) >> 3)] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1));
    else at = from + (x * bits) / 8;
    const through = mask + maskRow * size <= b.length && (b[mask + (size - 1 - y) * maskRow + (x >> 3)] >> (7 - (x & 7))) & 1;
    const alpha = bits === 32 ? b[at + 3] : through ? 0 : 255;
    if (alpha) solid = true;
    out.set([b[at + 2], b[at + 1], b[at], alpha], to);
  }
  // Old 32-bit icons leave the alpha channel empty.
  if (!solid) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return png(size, out);
}

export function drawable(uri: string): string | null {
  if (!uri.startsWith("data:image/x-icon")) return uri;
  const b = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
  const parts: { size: number; bits: number; data: Buffer }[] = [];
  for (let i = 0; i < b.readUInt16LE(4) && 22 + i * 16 <= b.length; i++) {
    const e = 6 + i * 16, at = b.readUInt32LE(e + 12);
    parts.push({ size: b[e] || 256, bits: b.readUInt16LE(e + 6), data: b.subarray(at, at + b.readUInt32LE(e + 8)) });
  }
  for (const p of parts.sort((x, y) => y.size - x.size || y.bits - x.bits)) {
    try {
      const data = p.data.readUInt32BE(0) === 0x89504e47 ? p.data : bitmap(p.data);
      if (data) return `data:image/png;base64,${data.toString("base64")}`;
    } catch {}
  }
  return null;
}
