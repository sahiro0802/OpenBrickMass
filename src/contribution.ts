export const colors = [
  "unknown", "Black", "White", "Light Bluish Gray", "Dark Bluish Gray",
  "Light Gray", "Dark Gray", "Red", "Blue", "Yellow", "Green", "Tan",
  "Orange", "Brown", "Transparent", "Other",
];

// A free-text search is not necessarily a part ID. Leave ambiguous names blank.
export function partCandidate(query: string) {
  const value = query.trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(value) && /[0-9]/.test(value)
    ? value : "";
}

export function contributionLink(query: string, color: string) {
  const params = new URLSearchParams();
  const part = partCandidate(query);
  if (part) params.set("part", part);
  if (colors.includes(color)) params.set("color", color);
  return params.size ? "/contribute?" + params.toString() : "/contribute";
}

export function readPrefill(search: string) {
  const params = new URLSearchParams(search);
  const color = params.get("color") ?? "";
  return {
    part: partCandidate(params.get("part") ?? ""),
    color: colors.includes(color) ? color : "unknown",
  };
}

export async function copyReceipt(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const previous = document.activeElement;
    const area = document.createElement("textarea");
    try {
      area.value = value;
      area.readOnly = true;
      area.style.position = "fixed";
      document.body.appendChild(area);
      area.select();
      return document.execCommand("copy") === true;
    } catch {
      return false;
    } finally {
      area.remove();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    }
  }
}
