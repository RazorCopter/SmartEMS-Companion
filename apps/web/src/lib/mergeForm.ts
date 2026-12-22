/**
 * Merges fresh values from the device into a form being edited.
 * Untouched fields follow the device; edited fields stay, and are reported when the device changed them too.
 */
export function mergeRemoteForm<T extends object>(base: T, mine: T, remote: T): { form: T; conflicts: Array<keyof T> } {
  const form = { ...remote };
  const conflicts: Array<keyof T> = [];
  for (const key of Object.keys(remote) as Array<keyof T>) {
    if (mine[key] === base[key]) continue;
    form[key] = mine[key];
    if (remote[key] !== base[key] && remote[key] !== mine[key]) conflicts.push(key);
  }
  return { form, conflicts };
}
