"use client";

import { useState } from "react";
import { applyTheme, THEME_CHOICES, type ThemeChoice } from "@/lib/theme";
import { Button } from "./button";

const LABELS: Record<ThemeChoice, string> = {
  system: "Seguir o sistema",
  light: "Claro",
  dark: "Escuro",
};

/**
 * Seletor de tema do painel do balcão (preparação, 9.2). Nesta etapa só aparece na vitrine
 * /dev/design; ainda não guarda a escolha. Lembrar a escolha entre visitas fica para a etapa do painel.
 */
export function ThemeSwitch() {
  const [choice, setChoice] = useState<ThemeChoice>("system");

  return (
    <div role="group" aria-label="Tema" className="flex flex-wrap gap-2">
      {THEME_CHOICES.map((value) => (
        <Button
          key={value}
          variant={choice === value ? "primary" : "secondary"}
          aria-pressed={choice === value}
          onClick={() => {
            setChoice(value);
            applyTheme(value, document.documentElement);
          }}
        >
          {LABELS[value]}
        </Button>
      ))}
    </div>
  );
}
