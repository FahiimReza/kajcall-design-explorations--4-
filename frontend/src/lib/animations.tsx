import React from 'react';
import { motion, type Transition, type Variants } from 'motion/react';

/**
 * Shared KajCall subtle motion system powered by Framer Motion (`motion/react`).
 * Tuned for restrained, crisp operational UI: exponential ease-out curves,
 * staggered list entry, smooth scale-up view transitions, and gentle live pulses.
 */

export const KAJ_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const KAJ_SPRING: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 32,
  mass: 0.85,
};

/**
 * Smooth scale-up + fade transition for switching between Admin, Dispatch, and Mobile views.
 */
export const VIEW_SCALE_VARIANTS: Variants = {
  initial: {
    opacity: 0,
    scale: 0.972,
    y: 8,
  },
  animate: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: {
      duration: 0.28,
      ease: KAJ_EASE,
    },
  },
  exit: {
    opacity: 0,
    scale: 0.985,
    y: -6,
    transition: {
      duration: 0.16,
      ease: [0.4, 0, 1, 1],
    },
  },
};

/**
 * Parent container variant for staggered fade-in lists (worker cards, call rows, event items).
 */
export const STAGGER_CONTAINER_VARIANTS: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.045,
      delayChildren: 0.03,
    },
  },
};

/**
 * Child item variant for staggered fade-in + subtle upward settle.
 */
export const STAGGER_ITEM_VARIANTS: Variants = {
  hidden: {
    opacity: 0,
    y: 12,
    scale: 0.982,
  },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.28,
      ease: KAJ_EASE,
    },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    transition: {
      duration: 0.15,
      ease: [0.4, 0, 1, 1],
    },
  },
};

/**
 * Subtle entry fade + slight rise for panels, receipts, and inspector drawers.
 */
export const PANEL_ENTRY_VARIANTS: Variants = {
  initial: {
    opacity: 0,
    y: 8,
    scale: 0.99,
  },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.24,
      ease: KAJ_EASE,
    },
  },
  exit: {
    opacity: 0,
    y: -4,
    scale: 0.99,
    transition: {
      duration: 0.15,
      ease: [0.4, 0, 1, 1],
    },
  },
};

/**
 * Subtle breathing opacity/scale transition for live indicators and active node halos.
 */
export const SUBTLE_PULSE_TRANSITION: Transition = {
  duration: 2.2,
  repeat: Infinity,
  ease: 'easeInOut',
};

interface SubtlePulseDotProps {
  active?: boolean;
  colorClass?: string;
  sizeClass?: string;
  haloColorClass?: string;
}

/**
 * Subtle Framer Motion live status dot with an understated radiating halo ring.
 */
export const SubtlePulseDot: React.FC<SubtlePulseDotProps> = ({
  active = true,
  colorClass = 'bg-emerald-400',
  sizeClass = 'w-2 h-2',
  haloColorClass,
}) => {
  const haloClass = haloColorClass || colorClass;

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 ${sizeClass}`}>
      {active && (
        <motion.span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full ${haloClass}`}
          initial={{ scale: 1, opacity: 0.55 }}
          animate={{ scale: [1, 2.1], opacity: [0.55, 0] }}
          transition={{
            duration: 2,
            repeat: Infinity,
            repeatDelay: 0.35,
            ease: 'easeOut',
          }}
        />
      )}
      <motion.span
        className={`relative rounded-full ${sizeClass} ${colorClass}`}
        animate={active ? { scale: [1, 1.14, 1], opacity: [0.92, 1, 0.92] } : undefined}
        transition={active ? SUBTLE_PULSE_TRANSITION : undefined}
      />
    </span>
  );
};
