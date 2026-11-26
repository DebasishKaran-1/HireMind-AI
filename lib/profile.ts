"use client";

import { useEffect, useState } from "react";

/** Recruiter identity captured during setup. Local-only until a backend exists. */
export interface RecruiterProfile {
  name: string;
  role: string;
  company: string;
  slug: string;
  accent: string;
}

const STORAGE_KEY = "hiremind.profile";

export function initialsOf(value: string) {
  return value.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

export function firstNameOf(value: string) {
  return value.trim().split(/\s+/)[0] ?? "";
}

export function saveProfile(profile: RecruiterProfile) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    /* storage unavailable — the prototype still works, it just won't remember. */
  }
}

export function readProfile(): RecruiterProfile | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Partial<RecruiterProfile>;
    if (typeof candidate.name !== "string" || !candidate.name.trim()) return null;
    return {
      name: candidate.name,
      role: typeof candidate.role === "string" ? candidate.role : "",
      company: typeof candidate.company === "string" ? candidate.company : "",
      slug: typeof candidate.slug === "string" ? candidate.slug : "",
      accent: typeof candidate.accent === "string" ? candidate.accent : "#202936"
    };
  } catch {
    return null;
  }
}

/** Null on the server and the first client render, so hydration always matches. */
export function useRecruiterProfile() {
  const [profile, setProfile] = useState<RecruiterProfile | null>(null);
  useEffect(() => setProfile(readProfile()), []);
  return profile;
}
