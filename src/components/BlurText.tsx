import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

interface BlurTextProps {
  text: string;
  className?: string;
}

/**
 * React Bits BlurText transition for month changes in the header.
 */
export function BlurText({ text, className }: BlurTextProps) {
  const reducedMotion = useReducedMotion();

  if (reducedMotion) {
    return <span className={className}>{text}</span>;
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={text}
        className={className}
        initial={{ opacity: 0, filter: 'blur(7px)', y: 4 }}
        animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
        exit={{ opacity: 0, filter: 'blur(6px)', y: -4 }}
        transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
      >
        {text}
      </motion.span>
    </AnimatePresence>
  );
}
