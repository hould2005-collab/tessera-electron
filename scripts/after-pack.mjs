// electron-builder's afterPack, before it signs: Electron's default app comes along when
// Electron is taken from node_modules (`electronDist`), and a packaged app never loads it.
import { rmSync } from 'node:fs';
import { join } from 'node:path';

export default function afterPack(context) {
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  rmSync(join(app, 'Contents/Resources/default_app.asar'), { force: true });
}
