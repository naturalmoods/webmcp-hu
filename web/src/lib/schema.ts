// A toolok `inputSchema`-ja lapos paraméterlistává, az adatlaphoz és a közös eszközoldalhoz.
type JsonSchema = {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
};

type SchemaProp = {
  name: string;
  depth: number;
  type: string;
  required: boolean;
  enumValues?: string[];
  description?: string;
};

const formatType = (def?: JsonSchema): string => {
  if (!def) return '?';
  const base = Array.isArray(def.type) ? def.type.join(' | ') : (def.type ?? (def.properties ? 'object' : def.items ? 'array' : '?'));
  if (base === 'array' && def.items) {
    const itemType = Array.isArray(def.items.type) ? def.items.type.join(' | ') : (def.items.type ?? (def.items.properties ? 'object' : undefined));
    if (itemType) return `array<${itemType}>`;
  }
  return base;
};

const extractEnum = (def?: JsonSchema): string[] | undefined => {
  const raw = Array.isArray(def?.enum) ? def.enum : Array.isArray(def?.items?.enum) ? def.items.enum : undefined;
  if (!raw?.length) return undefined;
  return raw.slice(0, 12).map((v) => String(v));
};

export const schemaProps = (schema: unknown): { topCount: number; items: SchemaProp[] } => {
  const sc = schema as JsonSchema | null;
  if (!sc?.properties) return { topCount: 0, items: [] };
  const topCount = Object.keys(sc.properties).length;
  const out: SchemaProp[] = [];
  const walk = (props: Record<string, JsonSchema>, requiredList: string[] | undefined, prefix: string, depth: number) => {
    if (depth > 4 || out.length >= 60) return;
    const req = new Set(requiredList ?? []);
    for (const [key, def] of Object.entries(props)) {
      if (out.length >= 60) break;
      const fullName = prefix ? `${prefix}.${key}` : key;
      out.push({
        name: fullName,
        depth,
        type: formatType(def),
        required: req.has(key),
        enumValues: extractEnum(def),
        description: def?.description,
      });
      if (def?.properties && Object.keys(def.properties).length) {
        walk(def.properties, def.required, fullName, depth + 1);
      } else if (def?.items?.properties && Object.keys(def.items.properties).length) {
        walk(def.items.properties, def.items.required, `${fullName}[]`, depth + 1);
      }
    }
  };
  walk(sc.properties, sc.required, '', 0);
  return { topCount, items: out };
};
