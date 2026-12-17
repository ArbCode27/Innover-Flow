"use client";

import { ZoomIn } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { CRM_FOCUS_RING } from "../../_lib/crm-theme";
import { ImageZoomDialog } from "./image-zoom-dialog";

interface ImageMessageProps {
  src: string;
  caption?: string;
  isOutgoing: boolean;
}

const GENERIC_CAPTIONS = new Set(["imagen", "image"]);

export const ImageMessage = ({ src, caption }: ImageMessageProps) => {
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const trimmedCaption = caption?.trim();
  const visibleCaption =
    trimmedCaption && !GENERIC_CAPTIONS.has(trimmedCaption.toLowerCase())
      ? trimmedCaption
      : "";
  const altText = visibleCaption || "Imagen enviada en la conversación";

  return (
    <>
      <button
        type="button"
        className={cn(
          CRM_FOCUS_RING,
          "group relative block cursor-zoom-in rounded-2xl",
        )}
        onClick={() => setIsZoomOpen(true)}
        aria-label="Ampliar imagen">
        <Image
          src={src}
          alt={altText}
          width={320}
          height={400}
          unoptimized
          className="max-h-80 w-auto max-w-[min(19rem,72vw)] rounded-2xl object-contain sm:max-w-80"
        />
        <span className="pointer-events-none absolute right-2 bottom-2 flex size-8 items-center justify-center rounded-full bg-black/65 text-white opacity-90 shadow-sm transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100">
          <ZoomIn className="size-4" aria-hidden="true" />
        </span>
      </button>

      {visibleCaption ? (
        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed opacity-80">
          {visibleCaption}
        </p>
      ) : null}

      <ImageZoomDialog
        open={isZoomOpen}
        src={src}
        alt={altText}
        caption={visibleCaption}
        onOpenChange={setIsZoomOpen}
      />
    </>
  );
};
