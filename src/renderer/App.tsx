import type { AppBridge } from '../core/app-page';
import { usePage } from './bridge';
import { WindowPage } from './WindowPage';

export function App({ bridge }: { bridge: AppBridge }): React.JSX.Element | null {
  const page = usePage(bridge);
  if (page === null) return null;
  switch (page.kind) {
    case 'window': return <WindowPage page={page} />;
    // The overlay and the corner come in M3 step 5.
    case 'overlay': case 'corner': return null;
  }
}
