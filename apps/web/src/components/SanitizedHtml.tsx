"use client";

import { useEffect, useState } from "react";
import DOMPurify from "dompurify";

// DOMPurify needs a real DOM, so the markup is only produced in the browser.
export function SanitizedHtml({ html, className }: { html: string; className?: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return <div className={className} dangerouslySetInnerHTML={{ __html: mounted ? DOMPurify.sanitize(html) : "" }} />;
}
