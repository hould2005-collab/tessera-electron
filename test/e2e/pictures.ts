// A picture of the whole window, as a person sees it: the window's own page, then every view on
// it that is shown (terminals, the viewer, the overlay, the corner), each drawn over it at its
// bounds from its own `capturePage`. Views draw above the page, so no single capture has them all.
// Put together in main from the bitmaps (premultiplied BGRA, so drawing over is src + dst·(1−αsrc)):
// the app's pages allow no `data:` images. The window must be in front: a covered window's views
// don't draw (TESTING.md, M3 step 0).

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ElectronApplication } from '@playwright/test';

export async function picture(app: ElectronApplication, file: string): Promise<void> {
  const png = await app.evaluate(async ({ BrowserWindow, nativeImage, screen }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#window'));
    if (win === undefined) throw new Error('no window');
    const scale = screen.getDisplayMatching(win.getBounds()).scaleFactor;
    const [cw, ch] = win.getContentSize();
    const W = Math.round((cw ?? 0) * scale);
    const H = Math.round((ch ?? 0) * scale);
    const out = Buffer.alloc(W * H * 4);
    const draw = (img: Electron.NativeImage, at: { x: number; y: number; width: number; height: number }) => {
      // A capture is in the display's pixels: its width comes from its length and shape.
      const src = img.toBitmap();
      const sw = Math.round(Math.sqrt((src.length / 4) * img.getAspectRatio()));
      const w = Math.min(sw, Math.round(at.width * scale));
      const h = Math.min(sw === 0 ? 0 : src.length / 4 / sw, Math.round(at.height * scale));
      const x0 = Math.round(at.x * scale);
      const y0 = Math.round(at.y * scale);
      for (let y = 0; y < h && y0 + y < H; y++) {
        if (y0 + y < 0) continue;
        for (let x = 0; x < w && x0 + x < W; x++) {
          if (x0 + x < 0) continue;
          const s = (y * sw + x) * 4;
          const d = ((y0 + y) * W + x0 + x) * 4;
          const k = 1 - (src[s + 3] ?? 0) / 255;
          for (let c = 0; c < 4; c++) out[d + c] = Math.round((src[s + c] ?? 0) + (out[d + c] ?? 0) * k);
        }
      }
    };
    // A covered window's capture fails or comes back empty for a while: tried again, then the
    // test fails rather than keep a picture with a view missing.
    const capture = async (wc: Electron.WebContents, what: string): Promise<Electron.NativeImage> => {
      let problem = `${what} drew nothing`;
      for (let i = 0; i < 5; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 500));
        try {
          const img = await wc.capturePage();
          if (!img.isEmpty()) return img;
        } catch (e) { problem = `${what}: ${String(e)}`; }
      }
      throw new Error(problem);
    };
    draw(await capture(win.webContents, 'the window\'s page'), { x: 0, y: 0, width: cw ?? 0, height: ch ?? 0 });
    for (const c of win.contentView.children) {
      if (!('webContents' in c)) continue;
      const v = c as Electron.WebContentsView;
      if (v.getVisible() && !v.webContents.isDestroyed()) draw(await capture(v.webContents, v.webContents.getURL()), v.getBounds());
    }
    return nativeImage.createFromBitmap(out, { width: W, height: H, scaleFactor: scale }).toPNG().toString('base64');
  });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(png, 'base64'));
}
