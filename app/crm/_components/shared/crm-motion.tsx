"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion, type HTMLMotionProps } from "motion/react";
import { cn } from "@/lib/utils";

export const CRM_EASE = [0.16, 1, 0.3, 1] as const;

export const crmFadeUp = {
  hidden: { opacity: 0, y: 15 },
  show: { opacity: 1, y: 0 },
};

export const crmStagger = {
  hidden: {},
  show: {
    transition: {
      staggerChildren: 0.06,
      delayChildren: 0.04,
    },
  },
};

interface CrmMotionProps extends HTMLMotionProps<"div"> {
  children: ReactNode;
  delay?: number;
}

export const CrmFadeIn = ({
  children,
  className,
  delay = 0,
  ...props
}: CrmMotionProps) => {
  const reduceMotion = useReducedMotion();

  if (reduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, delay, ease: CRM_EASE }}
      {...props}>
      {children}
    </motion.div>
  );
};

export const CrmStagger = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  const reduceMotion = useReducedMotion();

  if (reduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      variants={crmStagger}
      initial="hidden"
      animate="show">
      {children}
    </motion.div>
  );
};

export const CrmStaggerItem = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  const reduceMotion = useReducedMotion();

  if (reduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={cn(className)}
      variants={crmFadeUp}
      transition={{ duration: 0.36, ease: CRM_EASE }}>
      {children}
    </motion.div>
  );
};
