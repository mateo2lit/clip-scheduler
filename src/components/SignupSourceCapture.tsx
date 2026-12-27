"use client";

import { useEffect } from "react";
import { rememberSignupSource } from "@/lib/signupSource";

/** Remembers, in this browser, which link or site brought the visitor here. Shows nothing. */
export function SignupSourceCapture() {
  useEffect(() => rememberSignupSource(), []);
  return null;
}
