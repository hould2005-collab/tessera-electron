// Spike B's font check, on its own (no zellij): does a page in Electron find the installed
// "JetBrainsMono Nerd Font Mono" by name, icons included? Run with
// `npx electron test/spikes/electron/font-check.mjs`; it prints one JSON line and quits.
import { app, BrowserWindow } from 'electron';

const page = `<!doctype html><canvas id=c width=64 height=64></canvas><script>
const c = document.getElementById('c'), x = c.getContext('2d', { willReadFrequently: true });
const ink = (text, font) => {
  x.clearRect(0, 0, 64, 64); x.font = '40px ' + font; x.fillStyle = '#000'; x.textBaseline = 'top';
  x.fillText(text, 4, 4);
  return Array.from(x.getImageData(0, 0, 64, 64).data.filter((_, i) => i % 4 === 3)).join(',');
};
const width = (font) => { x.font = '13px ' + font; return x.measureText('abcdefghij').width; };
const named = '"JetBrainsMono Nerd Font Mono"', none = '"NoSuchFont zm"';
const glyph = (ch) => {
  const a = ink(ch, named), b = ink(ch, none);
  return { ink: a.split(',').filter((v) => v !== '0').length, differsFromFallback: a !== b };
};
window.result = {
  width: { named: width(named + ', serif'), menlo: width('Menlo'), serif: width('serif') },
  folder: glyph('\\uf07c'), powerline: glyph('\\ue0b0'), letter: glyph('g'),
};
</script>`;

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 200, height: 200 });
  await w.loadURL(`data:text/html,${encodeURIComponent(page)}`);
  console.log(JSON.stringify(await w.webContents.executeJavaScript('window.result')));
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
