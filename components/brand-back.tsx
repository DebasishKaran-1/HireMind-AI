"use client";

import { useRouter } from "next/navigation";

type BrandBackProps = {
  className?: string;
  fallbackHref?: string;
};

export function BrandBack({ className = "setup-brand", fallbackHref = "/workspace" }: BrandBackProps) {
  const router = useRouter();

  function goBack() {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push(fallbackHref);
    }
  }

  return (
    <button type="button" className={className} onClick={goBack} aria-label="Go back">
      HireMind<i>AI</i>
    </button>
  );
}
