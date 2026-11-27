import { afterEach, describe, expect, it, vi } from "vitest";
import { TimeoutError, withTimeout } from "./with-timeout";

afterEach(() => {
  vi.useRealTimers();
});

describe("withTimeout", () => {
  it("devolve o valor quando a promessa termina a tempo", async () => {
    await expect(withTimeout(Promise.resolve(42), 100)).resolves.toBe(42);
  });

  it("repassa o erro da promessa", async () => {
    await expect(withTimeout(Promise.reject(new Error("falhou")), 100)).rejects.toThrow("falhou");
  });

  it("rejeita com TimeoutError quando a promessa nunca termina", async () => {
    vi.useFakeTimers();
    const pending = withTimeout(new Promise(() => {}), 3000);
    const assertion = expect(pending).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(3000);
    await assertion;
  });
});
