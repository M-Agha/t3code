import { expect, it, vi } from "vite-plus/test";

/** True at the 23rd look: at one in 50 ms that is after more than the second Vitest gives. */
const late = () => {
  let looks = 0;
  return () => ++looks > 22;
};

it("a wait that names no limit outlasts Vitest's own second", async () => {
  const [first, second, third, fourth] = [late(), late(), late(), late()];
  await Promise.all([
    vi.waitFor(() => expect(first()).toBe(true)),
    vi.waitFor(() => expect(second()).toBe(true), { interval: 50 }),
    vi.waitUntil(third),
    expect.poll(fourth).toBe(true),
  ]);
});

it("a limit that the caller names still ends the wait", async () => {
  const look = vi.fn(() => false);
  const fails = () => expect(look()).toBe(true);
  await Promise.all([
    expect(vi.waitFor(fails, 50)).rejects.toThrow("expected false to be true"),
    expect(vi.waitFor(fails, { timeout: 50 })).rejects.toThrow("expected false to be true"),
    expect(vi.waitUntil(look, 50)).rejects.toThrow("Timed out in waitUntil!"),
    expect(vi.waitUntil(look, { timeout: 50 })).rejects.toThrow("Timed out in waitUntil!"),
    expect(expect.poll(look, { timeout: 50 }).toBe(true)).rejects.toThrow(),
  ]);
  // Two or three looks each; the default would give one alone a hundred.
  expect(look.mock.calls.length).toBeLessThan(40);
});
