// JSON with object keys sorted at every depth (arrays keep their order), so two values that
// differ only in key order serialize identically. Used to hash request bodies and content.
// Import-free. Follows JSON.stringify for everything else: toJSON is applied, undefined and
// function members are dropped, and an undefined top-level value gives "null".

function serialize(value: unknown): string | undefined {
  let v = value;
  if (v !== null && typeof v === "object" && typeof (v as { toJSON?: unknown }).toJSON === "function") {
    v = (v as { toJSON: () => unknown }).toJSON();
  }
  if (Array.isArray(v)) return `[${v.map((x) => serialize(x) ?? "null").join(",")}]`;
  if (v !== null && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    const parts: string[] = [];
    for (const k of Object.keys(obj).sort()) {
      const s = serialize(obj[k]);
      if (s !== undefined) parts.push(`${JSON.stringify(k)}:${s}`);
    }
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(v) as string | undefined;
}

export function stableStringify(value: unknown): string {
  return serialize(value) ?? "null";
}
