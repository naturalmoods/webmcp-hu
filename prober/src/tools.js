// A lap által megadott metaadat nem megbízható. Hibás/részleges mérésből nem lesz „clean”.
'use strict';

function validateTools(tools) {
  if (!Array.isArray(tools) || tools.length > 512) throw new Error('invalid-tool-metadata: tool count');
  let bytes = 0;
  const text = (value, limit) => {
    if (value == null) return null;
    if (typeof value !== 'string' || value.length > limit) throw new Error('invalid-tool-metadata: text');
    return value;
  };
  const object = (value, limit) => {
    if (value == null) return null;
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-tool-metadata: object');
    const encoded = JSON.stringify(value);
    if (!encoded || Buffer.byteLength(encoded) > limit) throw new Error('invalid-tool-metadata: JSON size');
    const copy = JSON.parse(encoded);
    if (!copy || typeof copy !== 'object' || Array.isArray(copy)) throw new Error('invalid-tool-metadata: JSON object');
    return copy;
  };
  return tools.map(tool => {
    if (!tool || typeof tool !== 'object' || typeof tool.name !== 'string' || !tool.name.trim()) {
      throw new Error('invalid-tool-metadata: name');
    }
    const out = {
      name: text(tool.name, 256), title: text(tool.title, 1000), description: text(tool.description, 10000),
      inputSchema: object(tool.inputSchema, 65536), annotations: object(tool.annotations, 8192),
      surface: text(tool.surface, 128), api: text(tool.api, 128),
    };
    bytes += Buffer.byteLength(JSON.stringify(out));
    if (bytes > 2 * 1024 * 1024) throw new Error('invalid-tool-metadata: total size');
    return out;
  });
}

module.exports = { validateTools };
