/* Unpuzzling Words — the picture people see when a link to the game is sent: GET /og.png on the score server.
   Messages apps don't run the page's code, so they can't see it repaint itself. This paints the picture for them,
   in the newest puzzle's colors. og-base.png, one of the site's files, uses only 16 colors, from the primary (0) to
   the secondary (15), so changing puzzles only means rewriting that short list of colors inside the file. */
const SITE = "https://unpuzzlingwords.com/";
let base = null; // this copy of the server remembers the file
async function blank() {
  if (!base) { const r = await fetch(SITE + "og-base.png"); if (!r.ok) throw new Error("og-base.png " + r.status); base = new Uint8Array(await r.arrayBuffer()); }
  return base.slice();
}
const crc = (bytes) => { let c = -1; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
const parse = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Paints a 16-color PNG in two colors. */
export function paint(png, primary, secondary) {
  const view = new DataView(png.buffer), a = parse(primary), b = parse(secondary);
  let at = 8; // each part of a PNG is: length, name, contents, checksum
  while (view.getUint32(at + 4) !== 0x504c5445) at += 12 + view.getUint32(at); // "PLTE", the list of colors
  const size = view.getUint32(at), first = at + 8;
  for (let i = 0; i < size; i++) png[first + i] = Math.round(a[i % 3] + (b[i % 3] - a[i % 3]) * Math.floor(i / 3) / (size / 3 - 1));
  view.setUint32(first + size, crc(png.subarray(at + 4, first + size)));
  return png;
}

/** The answer to GET /og.png. `newest` finds the newest puzzle. On any trouble, it points to the original gold picture. */
export async function preview(method, newest) {
  try {
    const p = await newest(), png = paint(await blank(), p.primary, p.secondary);
    return new Response(method === "HEAD" ? null : png, { headers: { "content-type": "image/png", "content-length": String(png.length), "cache-control": "public, max-age=60", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "cross-origin" } });
  } catch (e) { console.error(e); return new Response(null, { status: 302, headers: { location: SITE + "og.png", "cache-control": "no-store" } }); }
}
