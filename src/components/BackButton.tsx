"use client";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { canGoBack } from "./NavDepth";

/** Goes one step back in the app; if this is the first page opened, goes to `href` instead. */
export function BackButton({ href, label = "Back" }: { href: string; label?: string }) {
  const router = useRouter();
  return (
    <a href={href} aria-label={label}
      onClick={(e) => { e.preventDefault(); if (canGoBack()) router.back(); else router.push(href); }}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] border border-edge bg-white">
      <Icon name="back" />
    </a>
  );
}
