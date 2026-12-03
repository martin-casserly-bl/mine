export function formatTime(ms: number): string {
  const ticks = Math.floor(Math.max(0, ms) / 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(ticks / 360000))}:${pad(Math.floor(ticks / 6000) % 60)}:${pad(Math.floor(ticks / 100) % 60)}.${pad(ticks % 100)}`;
}

export function element<T extends HTMLElement>(id: string, type: { new(): T }): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing or invalid element: ${id}`);
  return found;
}
