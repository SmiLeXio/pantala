import type { CSSProperties } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";

export type { IconSvgElement };

interface UiIconProps {
  icon: IconSvgElement;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}

/** Thin wrapper around Hugeicons so every icon shares the same defaults. */
export function UiIcon({
  icon,
  size = 16,
  strokeWidth = 1.5,
  className,
  style,
}: UiIconProps) {
  return (
    <HugeiconsIcon
      icon={icon}
      size={size}
      strokeWidth={strokeWidth}
      className={className}
      style={style}
      aria-hidden
      focusable="false"
    />
  );
}
