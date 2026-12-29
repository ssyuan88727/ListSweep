import type { SVGProps } from 'react';

export type IconProps = SVGProps<SVGSVGElement>;

const BASE_ICON_CLASS = 'h-4 w-4 shrink-0';

function mergeClass(className?: string): string {
  return className ? `${BASE_ICON_CLASS} ${className}` : BASE_ICON_CLASS;
}

const DEFAULT_SVG_PROPS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
};

export function RefreshIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export function FilterIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M3 5h18l-7 8v5l-4 2v-7L3 5z" />
    </svg>
  );
}

export function ResetIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

export function ApplySortIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M12 16V4" />
      <path d="m7 9 5-5 5 5" />
      <path d="M4 20h16" />
    </svg>
  );
}

export function SelectAllIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <rect x="3" y="3" width="14" height="14" rx="2" />
      <path d="m7 10 2 2 4-4" />
      <path d="M21 7v12a2 2 0 0 1-2 2H7" />
    </svg>
  );
}

export function ClearSelectionIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="m9 9 6 6" />
      <path d="m15 9-6 6" />
    </svg>
  );
}

export function TrashIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}

export function MoveIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M4 4h6l2 2h8a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
      <path d="M9 13h6" />
      <path d="m12 10 3 3-3 3" />
    </svg>
  );
}

export function CopyIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function DedupeIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M4 16V6a2 2 0 0 1 2-2h10" />
      <path d="M11 14h6" />
    </svg>
  );
}

export function DeadLinkIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.5 5.4" />
      <path d="M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 0 0 7.07 7.07l1.6-1.6" />
      <path d="m3 3 18 18" />
    </svg>
  );
}

export function UndoIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

export function PauseIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </svg>
  );
}

export function PlayIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

export function StopIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <rect x="5" y="5" width="14" height="14" rx="2" />
    </svg>
  );
}

export function CloseIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

export function LockIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function AlertIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

export function ExternalLinkIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

export function ChevronUpIcon({ className, ...props }: IconProps) {
  return (
    <svg {...DEFAULT_SVG_PROPS} className={mergeClass(className)} {...props}>
      <path d="m18 15-6-6-6 6" />
    </svg>
  );
}
