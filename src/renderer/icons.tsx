// The few symbols the window uses, drawn as 0.2's SF Symbols are: thin strokes in the text's colour.

interface IconProps { size?: number; className?: string }

function svg(size: number, className: string | undefined, children: React.ReactNode): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25}
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {children}
    </svg>
  );
}

export const SidebarLeft = ({ size = 14, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M6 2.5v11" /></>);

export const SidebarRight = ({ size = 14, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M10 2.5v11" /></>);

export const Plus = ({ size = 14, className }: IconProps): React.JSX.Element =>
  svg(size, className, <path d="M8 3v10M3 8h10" />);

export const Panes = ({ size = 40, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="1.5" y="3" width="13" height="10" rx="1.5" /><path d="M5.8 3v10M10.2 3v10" /></>);

export const Folder = ({ size = 34, className }: IconProps): React.JSX.Element =>
  svg(size, className, <path d="M1.5 4.5a1 1 0 0 1 1-1h3.2l1.3 1.5h6.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" />);

export const Resume = ({ size = 34, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><circle cx="8" cy="8" r="6.5" /><path d="M10.8 6.2A3.2 3.2 0 1 0 11 9" /><path d="M11 4.5v1.9H9.1" /></>);
