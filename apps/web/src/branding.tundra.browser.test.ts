// Fork (Tundra on the phone), item 7: FORK.md, "Tundra on the phone".
import { expect, it } from "vite-plus/test";

import maskableIconUrl from "../../../assets/fork/tundra-web-maskable-512x512.png?url";
import { emulateDevice, PHONE } from "../test/touchDevice";

it("the maskable icon fills its square and keeps the Peak inside the safe zone", async () => {
  // A launcher shows the icon on the phone; the check itself reads pixels.
  await using _device = await emulateDevice(PHONE);
  const image = new Image();
  image.src = maskableIconUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);

  // The safe zone is the centred circle of 80% of the width; a mask may cut anything past it.
  const safeRadius = 0.4 * width;
  let transparent = 0;
  let peakOutside = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (data[at + 3]! < 255) transparent++;
      const outside = Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) > safeRadius;
      // The Peak's facets are the only colours that light (the sky stays under red 140).
      if (outside && data[at]! > 140) peakOutside++;
    }
  }
  expect(transparent).toBe(0);
  expect(peakOutside).toBe(0);
});
