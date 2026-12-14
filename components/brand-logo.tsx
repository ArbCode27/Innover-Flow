"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";

type BrandLogoProps = {
  className?: string;
};

export const BrandLogo = ({ className }: BrandLogoProps) => {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const src = mounted && resolvedTheme === "light" ? "/innover.png" : "/innoverdark.webp";

  return (
    <img
      src={src}
      alt="Innover"
      width={180}
      height={40}
      className={cn("h-9 w-auto object-contain object-left", className)}
    />
  );
};
