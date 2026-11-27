"use client";

import { useSyncExternalStore } from "react";

function subscribe(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

/**
 * O aparelho está conectado? `navigator.onLine` falso é confiável (sem rede nenhuma); verdadeiro não
 * garante internet de fato, por isso as telas também tratam a falha do próprio envio e da consulta.
 * No servidor e na hidratação vale "conectado": o aviso de "sem internet" só nasce no navegador.
 */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
