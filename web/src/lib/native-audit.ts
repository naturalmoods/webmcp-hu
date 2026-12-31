import { readFileSync } from 'node:fs';

export type NativeTool = {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  frameId?: string;
  backendNodeId?: number;
};
export type NativeResult = {
  host: string;
  status: 'confirmed' | 'no-native-tools' | 'inconclusive';
  checkedAt: string;
  url: string;
  httpStatus: number | null;
  reason: string;
  tools: NativeTool[];
  mainFrameId?: string;
  nativeSurface?: { registerToolSource?: string | null } | null;
};
export type NativeAudit = {
  version: number;
  mode: string;
  browser: string;
  flags: string[];
  controlPassed: boolean;
  startedAt: string;
  finishedAt: string;
  results: NativeResult[];
  publishedCount: number;
  error?: string;
};

/** Fail closed: a félbehagyott vagy kontroll nélküli futás nem publikálási bizonyíték. */
export function readNativeAudit(path: string): NativeAudit {
  const report = JSON.parse(readFileSync(path, 'utf8')) as NativeAudit;
  if (report.version !== 1 || report.mode !== 'native-cdp' || report.controlPassed !== true ||
      !report.browser || !Array.isArray(report.flags) ||
      !Number.isFinite(Date.parse(report.startedAt)) || !Number.isFinite(Date.parse(report.finishedAt)) ||
      !Array.isArray(report.results) || report.error ||
      !Number.isInteger(report.publishedCount) || report.results.length !== report.publishedCount) {
    throw new Error('Hiányos natív WebMCP-audit: befejezett, sikeres kontrollmérés szükséges.');
  }
  const hosts = new Set<string>();
  for (const result of report.results) {
    if (!result.host || hosts.has(result.host) || !['confirmed', 'no-native-tools', 'inconclusive'].includes(result.status)) {
      throw new Error('Hibás vagy ismétlődő host a natív auditban.');
    }
    hosts.add(result.host);
  }
  return report;
}

export function verificationError(result: NativeResult | undefined, hosts: string[]): string | null {
  if (!result || result.status !== 'confirmed') return 'nincs igazolt natív regisztráció';
  if (!Number.isFinite(Date.parse(result.checkedAt))) return 'hiányzik az ellenőrzés ideje';
  if (result.httpStatus == null || result.httpStatus < 200 || result.httpStatus >= 300) return 'nem sikeres HTTP-válasz';
  try {
    const url = new URL(result.url);
    if (url.protocol !== 'https:' || !hosts.includes(url.hostname)) return 'nem igazolt HTTPS-céloldal';
  } catch { return 'hibás céloldal URL'; }
  if (!result.nativeSurface?.registerToolSource?.includes('[native code]') || !result.mainFrameId) return 'hiányzik a natív felület bizonyítéka';
  if (!Array.isArray(result.tools) || result.tools.length === 0) return 'üres natív eszközkészlet';
  const names = new Set<string>();
  for (const tool of result.tools) {
    if (tool.frameId !== result.mainFrameId) return 'az eszköz nem a főkerethez tartozik';
    if (typeof tool.name !== 'string' || !tool.name.trim() || typeof tool.description !== 'string' || !tool.description.trim() || names.has(tool.name)) return 'hibás vagy ismétlődő natív eszköz';
    if (tool.inputSchema != null && (typeof tool.inputSchema !== 'object' || Array.isArray(tool.inputSchema))) return 'hibás bemeneti séma';
    names.add(tool.name);
  }
  return null;
}
