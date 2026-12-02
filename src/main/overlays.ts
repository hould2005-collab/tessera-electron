// The full-window overlay (the palette, the sheets, the questions) and the transfer panel's
// corner: two views of the app's own page above the terminals and the viewer, which main adds
// beneath them. Each is shown only while it has something to show, so otherwise clicks reach
// what is under it. While the overlay is up it keeps focus; when it goes, focus goes back to
// the view that had it, or to the one switched to meanwhile (`AppWindow.setModal`).

import { WebContentsView } from 'electron';
import type { Snapshot } from '../core/api';
import type { PageKind } from '../core/app-page';
import type { Layout } from '../core/layout';
import { cornerShown, cornerSize, overlayShown } from '../core/overlays';
import { appPreload, loadAppPage, type AppWindow } from './window';

export class Overlays {
  private readonly overlay: WebContentsView;
  private readonly corner: WebContentsView;
  private up = false;
  /** The size the corner's page measured for its rows. */
  private measured: { width: number; height: number } | null = null;

  constructor(private readonly w: AppWindow) {
    this.overlay = this.make('overlay');
    this.corner = this.make('corner');
    w.cornerSize = (s) => cornerSize(s, this.measured);
    w.onLayout((l, s) => { this.place(l, s); });
  }

  /** What the corner's page measured (`PageRequest` cornerSize). */
  cornerMeasured(width: number, height: number): void {
    if (this.measured?.width === width && this.measured.height === height) return;
    this.measured = { width, height };
    this.w.relayout();
  }

  private make(kind: PageKind): WebContentsView {
    // The corner measures its rows while it is shown, before anything else draws there.
    const v = new WebContentsView({ webPreferences: { preload: appPreload(), sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    v.setBackgroundColor('#00000000');
    v.setVisible(false);
    this.w.win.contentView.addChildView(v);
    this.w.addPage(v.webContents, kind);
    void loadAppPage(v.webContents, kind);
    return v;
  }

  private place(l: Layout, s: Snapshot | null): void {
    const corner = s !== null && cornerShown(s) && l.corner !== null;
    if (l.corner !== null) this.corner.setBounds(l.corner);
    this.corner.setVisible(corner);
    this.overlay.setBounds(l.overlay);
    const up = s !== null && overlayShown(s);
    if (up === this.up) return;
    this.up = up;
    this.overlay.setVisible(up);
    this.w.setModal(up ? this.overlay.webContents : null);
  }
}
