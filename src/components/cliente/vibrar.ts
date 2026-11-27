/** Vibração curta ao adicionar, onde o aparelho permite (Android; o iPhone não tem). */
export function vibrarCurto(): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(10);
    }
  } catch {
    // aparelho que recusa: sem vibração, e tudo bem
  }
}
