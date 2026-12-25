/** The time of a save, always later than the copy it replaces: two saves can fall in one millisecond. */
export const saveTime = (replaced?: string | null) =>
  new Date(Math.max(Date.now(), replaced ? Date.parse(replaced) + 1 : 0)).toISOString();
