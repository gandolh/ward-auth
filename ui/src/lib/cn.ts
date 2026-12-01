import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["ward-signpost", "ward-mono"],
      radius: ["ward", "ward-card"],
      shadow: ["ward", "ward-lg"],
      container: ["ward", "ward-account", "ward-pass"],
      font: ["ward", "ward-mono"],
      ease: ["ward"],
    },
    classGroups: {
      z: [{ z: ["overlay", "dialog"] }],
    },
  },
  override: {
    conflictingClassGroups: { "font-size": [] },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
