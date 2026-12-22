export const partPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
export function normalizeName(s: string) {
  return s
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en-US");
}
export function validate(o: Record<string, unknown>, hasPartPhoto: boolean) {
  const part = String(o.part_id ?? "")
    .trim()
    .toLowerCase();
  if (part && !partPattern.test(part)) throw Error("Invalid part number");
  if (!part && !hasPartPhoto)
    throw Error("A part photo is required when part number is unknown");
  const quantity = Number(o.quantity),
    total = Number(o.total_g),
    resolution = Number(o.resolution_g);
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    quantity > 100000 ||
    !Number.isFinite(total) ||
    total <= 0 ||
    total > 1000000 ||
    ![0.001, 0.01, 0.1, 1].includes(resolution) ||
    total < resolution
  )
    throw Error("Invalid quantity, weight or scale resolution");
  if (o.original !== true || o.cc0 !== true)
    throw Error("Original measurement and CC0 consent required");
  const color = String(o.color ?? "unknown").trim();
  const acceptedColors = new Set(["unknown", "Black", "White", "Light Bluish Gray", "Dark Bluish Gray", "Light Gray", "Dark Gray", "Red", "Blue", "Yellow", "Green", "Tan", "Orange", "Brown", "Transparent", "Other"]);
  if (!acceptedColors.has(color)) throw Error("Invalid color");
  const nickname =
    o.credit === true
      ? String(o.nickname ?? "")
          .normalize("NFKC")
          .trim()
          .replace(/\s+/g, " ")
      : "";
  if (nickname.length > 48 || /[\x00-\x1f\x7f]/.test(nickname))
    throw Error("Invalid nickname");
  const notes = String(o.notes ?? "").trim(),
    variant = String(o.variant ?? "").trim(),
    material = String(o.material ?? "").trim();
  if (notes.length > 500 || variant.length > 80 || material.length > 80)
    throw Error("Input too long");
  return {
    part,
    quantity,
    total,
    resolution,
    color,
    nickname,
    notes,
    variant,
    material,
  };
}
export function csvCell(v: unknown) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
export function canReview(role: string) {
  return ["owner", "admin", "moderator"].includes(role);
}
export function jpegSafe(b: Uint8Array) {
  if (
    b.length < 4 ||
    b.length > 1500000 ||
    b[0] !== 255 ||
    b[1] !== 216 ||
    b.at(-2) !== 255 ||
    b.at(-1) !== 217
  )
    return false;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i++] !== 255) return false;
    let m = b[i++];
    while (m === 255) m = b[i++];
    if (m === 218) return true;
    if (m === 217) return false;
    if (m === 225 || m === 237 || m === 254) return false;
    const n = (b[i] << 8) | b[i + 1];
    if (n < 2 || i + n > b.length) return false;
    i += n;
  }
  return false;
}
