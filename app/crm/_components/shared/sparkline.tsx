"use client";

interface SparklineProps {
  values: number[];
  className?: string;
  strokeClassName?: string;
}

export const Sparkline = ({
  values,
  className = "h-10 w-full",
  strokeClassName = "text-crm-accent",
}: SparklineProps) => {
  if (!values.length) {
    return <div className={className} aria-hidden="true" />;
  }

  const max = Math.max(1, ...values);
  const points = values
    .map((value, index) => {
      const x = values.length === 1 ? 50 : (index / (values.length - 1)) * 100;
      const y = 28 - (value / max) * 22;
      return `${x},${y}`;
    })
    .join(" ");
  const area = `0,32 ${points} 100,32`;

  return (
    <svg viewBox="0 0 100 32" className={`${className} transition-opacity duration-300`} aria-hidden="true">
      <polygon points={area} className={`${strokeClassName} opacity-15`} fill="currentColor" />
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={strokeClassName}
        points={points}
      />
    </svg>
  );
};
