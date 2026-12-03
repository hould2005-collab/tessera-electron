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

export const Ellipsis = ({ size = 14, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><circle cx="3.5" cy="8" r="0.6" fill="currentColor" /><circle cx="8" cy="8" r="0.6" fill="currentColor" /><circle cx="12.5" cy="8" r="0.6" fill="currentColor" /></>);

export const Lock = ({ size = 10, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" stroke="none" /><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" strokeWidth={1.6} /></>);

export const Warning = ({ size = 11, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M8 1.8 15 14H1z" fill="currentColor" stroke="none" /><path d="M8 6v4" stroke="var(--sidebar)" strokeWidth={1.6} /><circle cx="8" cy="12" r="0.5" fill="var(--sidebar)" stroke="var(--sidebar)" /></>);

export const WarningOutline = ({ size = 30, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M8 1.8 15 14H1z" /><path d="M8 6v4" /><circle cx="8" cy="12" r="0.3" /></>);

export const Server = ({ size = 28, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="2" y="2" width="12" height="5" rx="1" /><rect x="2" y="9" width="12" height="5" rx="1" /><path d="M4.5 4.5h.01M4.5 11.5h.01" /></>);

export const Box = ({ size = 30, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M8 1.5 14.5 4.5v7L8 14.5 1.5 11.5v-7z" /><path d="M1.5 4.5 8 7.5l6.5-3M8 7.5v7" /></>);

export const LockScreen = ({ size = 34, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="1.5" y="2" width="13" height="9" rx="1.5" /><path d="M5.5 14h5M8 11v3" /><rect x="6" y="6" width="4" height="3" rx="0.6" /><path d="M6.8 6V5a1.2 1.2 0 0 1 2.4 0v1" /></>);

export const Terminal = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="m4.5 6 2 2-2 2M8 10h3" /></>);

export const Copy = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="5" y="5" width="9" height="9" rx="1.5" /><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" /></>);

/** A conversation the app draws, not an agent's own pane. */
export const Chat = ({ size = 11, className }: IconProps): React.JSX.Element =>
  svg(size, className, <path d="M3 2.5h10A1.5 1.5 0 0 1 14.5 4v6a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 2.5v-2.5H3A1.5 1.5 0 0 1 1.5 10V4A1.5 1.5 0 0 1 3 2.5z" />);

export const Check = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <path d="m3 8.5 3 3 7-7" />);

export const Chevron = ({ size = 10, className }: IconProps): React.JSX.Element =>
  svg(size, className, <path d="m6 3.5 4.5 4.5L6 12.5" />);

export const Close = ({ size = 9, className }: IconProps): React.JSX.Element =>
  svg(size, className, <path d="M4 4l8 8M12 4l-8 8" strokeWidth={2} />);

export const Doc = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M4 1.5h5.5L13 5v9a.5.5 0 0 1-.5.5h-8.5a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z" /><path d="M9.5 1.5V5H13" /></>);

export const Laptop = ({ size = 13, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="3" y="3.5" width="10" height="7" rx="1" /><path d="M1.5 12.5h13" /></>);

export const Reload = ({ size = 13, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M13 8a5 5 0 1 1-1.6-3.7" /><path d="M13.2 2.2v2.6h-2.6" /></>);

export const Expand = ({ size = 13, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M9.5 2.5h4v4M13.5 2.5 9 7" /><path d="M6.5 13.5h-4v-4M2.5 13.5 7 9" /></>);

export const Shrink = ({ size = 13, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M13 7H9V3M9 7l4.5-4.5" /><path d="M3 9h4v4M7 9l-4.5 4.5" /></>);

export const Globe = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><circle cx="8" cy="8" r="6.2" /><path d="M1.8 8h12.4M8 1.8c2 2 2 10.4 0 12.4M8 1.8c-2 2-2 10.4 0 12.4" /></>);

export const Photo = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><rect x="1.5" y="3" width="13" height="10" rx="1.5" /><path d="m2 11.5 3.5-3.5 2.5 2.5 2-2 3.8 3.8" /><circle cx="10.8" cy="6" r="0.9" /></>);

export const Code = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <path d="m5 4.5-3.5 3.5L5 11.5M11 4.5l3.5 3.5-3.5 3.5M9.2 3 6.8 13" />);

export const DocText = ({ size = 12, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M4 1.5h5.5L13 5v9a.5.5 0 0 1-.5.5h-8.5a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z" /><path d="M9.5 1.5V5H13M5.8 8h4.4M5.8 10.5h4.4" /></>);

/** SF Symbols' square.and.pencil: the viewer's Edit. */
export const Pencil = ({ size = 13, className }: IconProps): React.JSX.Element =>
  svg(size, className, <><path d="M8 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V8" /><path d="M12.4 1.8l1.8 1.8-5.9 5.9-2.4.6.6-2.4z" /></>);
