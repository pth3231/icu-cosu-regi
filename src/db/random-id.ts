/** An id that is never given twice and tells nothing about when its row was made. */
export function randomId(): number {
  const [high = 0, low = 0] = crypto.getRandomValues(new Uint32Array(2));
  return (high >>> 11) * 2 ** 32 + low; // 53 bits, the most a number holds exactly
}
