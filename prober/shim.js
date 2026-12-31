// webmcp.hu prober — WebMCP capture shim
// Injected before any page script (Playwright addInitScript).
// Presents a WebMCP-capable surface so feature-detecting sites register their tools.
(() => {
  const captured = [];
  let overflow = false;
  const capture = (tool, surface, api) => {
    if (captured.length >= 512) { overflow = true; throw new Error('probe: tool limit exceeded'); }
    captured.push(norm(tool, surface, api));
  };

  const norm = (t, surface, api) => ({
    name: t && t.name,
    title: t && t.title,
    description: t && t.description,
    inputSchema: t && (t.inputSchema || t.input_schema),
    annotations: t && t.annotations,
    surface,
    api,
  });

  const makeMC = (surface) => {
    const mc = {
      // current spec
      registerTool(tool) {
        try { capture(tool, surface, 'registerTool'); } catch (e) { overflow = true; }
        return Promise.resolve();
      },
      unregisterTool() { return Promise.resolve(); },
      // Chrome EPP-era shape
      provideContext(ctx) {
        try {
          const list = (ctx && ctx.tools) || [];
          for (const t of list) capture(t, surface, 'provideContext');
        } catch (e) { overflow = true; }
        return Promise.resolve();
      },
      getTools() { return Promise.resolve(captured.slice()); },
      listTools() { return Promise.resolve(captured.slice()); },
      // never execute anything on a stranger's site
      executeTool() { return Promise.reject(new Error('probe: execution disabled')); },
      callTool() { return Promise.reject(new Error('probe: execution disabled')); },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      ontoolchange: null,
    };
    return mc;
  };

  const define = (obj, prop, value) => {
    try {
      Object.defineProperty(obj, prop, { get: () => value, configurable: true, enumerable: false });
    } catch (e) {}
  };

  define(document, 'modelContext', makeMC('document.modelContext'));
  define(navigator, 'modelContext', makeMC('navigator.modelContext'));
  define(navigator, 'modelContextTesting', makeMC('navigator.modelContextTesting'));

  // Deklaratív WebMCP: a <form toolname> űrlapokat a böngésző maga regisztrálja, nincs mit elfogni,
  // ezért a mérés végén olvassuk ki őket. (A WP Rocket-féle késleltetett szkriptek ettől sem futnak le.)
  const declarative = () =>
    Array.from(document.querySelectorAll ? document.querySelectorAll('form[toolname]') : [], (form) =>
      norm({ name: form.getAttribute('toolname'), description: form.getAttribute('tooldescription') }, 'form[toolname]', 'declarative'));

  window.__WEBMCP_PROBE__ = () => {
    if (overflow) throw new Error('invalid-tool-metadata: incomplete capture');
    return captured.concat(declarative());
  };
})();
