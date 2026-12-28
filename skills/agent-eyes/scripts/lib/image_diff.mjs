// Ignores the faint anti-aliasing noise between two renders of the same page.
const CHANNEL_TOLERANCE = 16;

function pixelChanged(before, after, x, y) {
  if (x >= before.width || y >= before.height || x >= after.width || y >= after.height) return true;
  const a = (y * before.width + x) * 4;
  const b = (y * after.width + x) * 4;
  for (let channel = 0; channel < 4; channel++) {
    if (Math.abs(before.data[a + channel] - after.data[b + channel]) > CHANNEL_TOLERANCE) return true;
  }
  return false;
}

/** Mark changed pixels red over a faded copy of the "after" image. */
export function diffImages(before, after) {
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  const data = Buffer.alloc(width * height * 4, 255);
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;
      if (pixelChanged(before, after, x, y)) {
        changed++;
        data[target + 1] = 0;
        data[target + 2] = 0;
      } else {
        const source = (y * after.width + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          data[target + channel] = 200 + after.data[source + channel] * 0.2;
        }
      }
    }
  }
  const percent = (changed / (width * height)) * 100;
  // Keep a tiny change visible instead of rounding it to "nothing changed".
  const changedPercent = changed ? Math.max(0.01, Math.round(percent * 100) / 100) : 0;
  return { changedPercent, image: { width, height, data } };
}
