interface ShinyTextProps {
  text: string;
  className?: string;
}

/**
 * Clean lightweight subtitle text without infinite CSS keyframe animations
 * (eliminates idle GPU/battery drain on mobile OLED screens).
 */
export function ShinyText({ text, className }: ShinyTextProps) {
  return <span className={className ? `shiny-text ${className}` : 'shiny-text'}>{text}</span>;
}
