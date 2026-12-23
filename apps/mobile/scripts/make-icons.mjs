#!/usr/bin/env node
// Draws every icon size from assets/mark.svg. Run it after changing the mark:
//   pnpm --filter @outpost/mobile icons
// The PNGs are committed, because a build reads them and must not depend on this script.
// Sizes and rules: https://docs.expo.dev/develop/user-interface/splash-screen-and-app-icon/
import { Buffer } from 'node:buffer';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Cork, the app's canvas colour. app-config.test.ts checks it and the mark against the tokens. */
const BACKGROUND = '#e7d7bd';
const RENDER = 2048;

const colour = readFileSync(at('../assets/mark.svg'), 'utf8');
/** Android tints these by their alpha alone, so every shape becomes white. */
const white = colour.replace(/fill="#[0-9a-f]{3,8}"/gi, 'fill="#ffffff"');

/** The mark without its empty border, so any viewBox works. */
async function render(svg) {
  const probe = await sharp(Buffer.from(svg)).metadata();
  const density = (72 * RENDER) / Math.max(probe.width, probe.height);
  return sharp(Buffer.from(svg), { density }).trim().png().toBuffer({ resolveWithObject: true });
}

/** Distance from the centre to the farthest visible pixel, in pixels of the rendered mark. */
async function radius({ data, info }) {
  const raw = await sharp(data).ensureAlpha().raw().toBuffer();
  let far = 0;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++)
      if (raw[(y * info.width + x) * 4 + 3] > 8)
        far = Math.max(far, Math.hypot(x - info.width / 2, y - info.height / 2));
  return far;
}

/** The mark centred on a square: `fill` is the longest side's share, `circle` a diameter's. */
async function draw(svg, size, { fill, circle, background }) {
  const mark = await render(svg);
  const longest = Math.max(mark.info.width, mark.info.height);
  const box = circle ? (longest * (circle * size)) / (2 * (await radius(mark))) : fill * size;
  const input = await sharp(mark.data)
    .resize(Math.round(box), Math.round(box), { fit: 'inside' })
    .toBuffer();
  const canvas = sharp({
    create: { width: size, height: size, channels: 4, background: background ?? '#00000000' },
  }).composite([{ input }]);
  // Apple refuses an app icon with an alpha channel. The composite has to finish before it goes.
  const png = await canvas.png().toBuffer();
  return background ? sharp(png).removeAlpha().png().toBuffer() : png;
}

/** An .ico file holding PNGs, which every current browser reads. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(size, entry);
    header.writeUInt8(size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

// Android shows the middle 66 of an adaptive icon's 108 units in every shape a phone may cut.
const SAFE_ZONE = 66 / 108;

const files = {
  '../assets/icon.png': await draw(colour, 1024, { fill: 0.66, background: BACKGROUND }),
  '../assets/adaptive-foreground.png': await draw(colour, 1024, { circle: SAFE_ZONE * 0.96 }),
  '../assets/adaptive-monochrome.png': await draw(white, 1024, { circle: SAFE_ZONE * 0.96 }),
  '../assets/splash.png': await draw(colour, 1024, { fill: 0.96 }),
  '../assets/notification.png': await draw(white, 96, { fill: 0.92 }),
  '../../web/src/app/favicon.ico': ico(
    await Promise.all(
      [16, 32, 48].map(async (size) => ({ size, png: await draw(colour, size, { fill: 1 }) })),
    ),
  ),
};
for (const [path, data] of Object.entries(files)) {
  writeFileSync(at(path), data);
  console.log(`${path.replace(/^(\.\.\/)+/, '')} ${data.length} bytes`);
}
