import { UiIcon, type IconSvgElement } from "./icons";
import { indicatorStyle, useSlidingIndicator } from "../lib/useSlidingIndicator";

export interface SegmentedIconItem {
  id: string;
  label: string;
  title: string;
  icon: IconSvgElement;
  testId?: string;
}

/**
 * Icon-only segmented control matching the top project tabs: a single rounded
 * pill slides between items while inactive icons stay muted.
 */
export function SegmentedIconControl({
  items,
  value,
  onChange,
  ariaLabel,
  testId,
  className,
}: {
  items: SegmentedIconItem[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  testId?: string;
  className?: string;
}) {
  const signature = items.map((item) => item.id).join("|");
  const { stripRef, setItemRef, indicator } = useSlidingIndicator(value, signature);
  return (
    <div
      ref={stripRef}
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
      className={`relative inline-flex items-center gap-0.5 rounded-md border border-line bg-panel-2/95 p-0.5 shadow-lg backdrop-blur-sm ${className ?? ""}`}
    >
      <span
        aria-hidden
        data-testid={testId ? `${testId}-indicator` : undefined}
        className="pointer-events-none absolute top-0 left-0 z-0 rounded bg-panel-2 shadow-[inset_0_0_0_1px_var(--color-line)] will-change-transform"
        style={indicatorStyle(indicator)}
      />
      {items.map((item) => {
        const selected = value === item.id;
        return (
          <button
            key={item.id}
            ref={setItemRef(item.id)}
            type="button"
            aria-pressed={selected}
            aria-label={`Markdown ${item.label}模式`}
            title={item.title}
            data-testid={item.testId}
            onClick={() => onChange(item.id)}
            className={`relative z-10 flex h-6 w-7 shrink-0 items-center justify-center rounded transition-colors outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--color-accent)] ${
              selected ? "text-accent" : "text-muted hover:text-ink"
            }`}
          >
            <UiIcon icon={item.icon} size={15} strokeWidth={1.7} />
          </button>
        );
      })}
    </div>
  );
}
