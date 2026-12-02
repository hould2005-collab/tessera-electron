import type { AppBridge } from '../core/app-page';
import { usePage } from './bridge';
import { CornerPage } from './CornerPage';
import { OverlayPage } from './OverlayPage';
import { WindowPage } from './WindowPage';

export function App({ bridge }: { bridge: AppBridge }): React.JSX.Element | null {
  const page = usePage(bridge);
  if (page === null) return null;
  switch (page.kind) {
    case 'window': return <WindowPage page={page} />;
    case 'overlay': return <OverlayPage page={page} />;
    case 'corner': return <CornerPage page={page} />;
  }
}
