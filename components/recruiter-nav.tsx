"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { initialsOf } from "@/lib/store";
import { BrandBack } from "@/components/brand-back";

export function RecruiterNav() {
  const { data: session } = useSession();
  const name = session?.user?.name ?? session?.user?.email ?? "";
  const firstName = name.split(" ")[0];
  const initials = name ? initialsOf(name) : "";
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  return <header className="app-top">
    <BrandBack className="brand" fallbackHref="/workspace" />
    <nav aria-label="Recruiter navigation"><Link href="/workspace">Overview</Link><Link href="/workspace?settings=open">Settings</Link><Link href="/workspace/company">Company</Link></nav>
    {session && (
      <div className="profile-menu" ref={ref}>
        <button type="button" className="profile-chip" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="true">
          {session.user?.image
            ? <img src={session.user.image} alt={firstName} className="profile-avatar" />
            : <span>{initials}</span>}
          {firstName}
        </button>
        {open && (
          <div className="profile-dropdown" role="menu">
            <div className="profile-dropdown-head">
              <strong>{name}</strong>
              {session.user?.email && <small>{session.user.email}</small>}
            </div>
            <button type="button" className="profile-dropdown-item" role="menuitem" onClick={() => signOut({ callbackUrl: "/" })}>
              Log out
            </button>
          </div>
        )}
      </div>
    )}
  </header>;
}
