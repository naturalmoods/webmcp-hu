// A közös eszközök regisztrálása a böngészőben.
// Ahol a böngésző nem ismeri az API-t, nem történik semmi.
export function registerTools(tools: { name: string; run(sites: any[], args: any): unknown }[]) {
  if ('modelContext' in document) {
    const mc = document.modelContext as { registerTool(tool: unknown): Promise<void> };
    let data: Promise<any[]> | undefined;
    const sites = (): Promise<any[]> => (data ??= fetch('/katalogus.json')
      .then(async (response) => {
        if (!response.ok) throw new Error('Catalog unavailable');
        return (await response.json()).sites;
      })
      .catch((error) => { data = undefined; throw error; }));
    for (const { run, ...tool } of tools) {
      void mc.registerTool({
        ...tool,
        async execute(input: object | undefined, { signal }: { signal: AbortSignal }) {
          signal.throwIfAborted();
          let abort!: () => void;
          const aborted = new Promise<never>((_, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, { once: true });
          });
          try {
            // Csak ez a hívás szakad meg, a közös katalógusletöltés nem.
            const catalog = await Promise.race([sites(), aborted]);
            signal.throwIfAborted();
            return run(catalog, input ?? {});
          } finally {
            signal.removeEventListener('abort', abort);
          }
        },
      }).catch((error) => console.warn('WebMCP registration failed:', tool.name, error));
    }
  }
}
