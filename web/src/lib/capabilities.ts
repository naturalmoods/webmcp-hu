// Képességcímkék. Szigorú szabály: a címke KIZÁRÓLAG megfigyelt toolnévből
// származhat. Ezért nem a katalógusban írjuk be őket kézzel — itt van egy
// leképezés toolnév → magyar címke, és a bejegyzés képességei ebből *állnak
// elő* a mért toolkészletből. Így kitalálni nem lehet őket, és 75 azonos
// Shopify-készletű oldalnál sem kell 75-ször leírni ugyanazt.
//
// Amit a címke NEM jelent: hogy kipróbáltuk. Toolt soha nem hívunk meg — a
// képesség azt mondja, mit *hirdet* az oldal, nem azt, hogy működik.

export type Capability = {
  /** Magyar címke. */
  label: string;
  /** A címkét megalapozó, tényleg megfigyelt toolnevek. */
  tools: string[];
};

/**
 * Címke → az őt megalapozó toolnevek. Egy tool több címkéhez is tartozhat;
 * a címke akkor jelenik meg, ha legalább egy toolja szerepel a mérésben.
 */
const MAP: { label: string; match: string[] }[] = [
  { label: 'Termékkeresés', match: ['search_catalog', 'search_products', 'get_product'] },
  { label: 'Kategóriaböngészés', match: ['browse_store', 'get_categories', 'get_category_products'] },
  { label: 'Termékváltozatok', match: ['show_variant'] },
  { label: 'Kosárkezelés', match: ['get_cart', 'create_cart', 'update_cart', 'cancel_cart'] },
  { label: 'Megrendelés és pénztár', match: ['proceed_to_checkout', 'manage_orders'] },
  { label: 'Szabályzat és GYIK', match: ['search_shop_policies_and_faqs', 'ask_business'] },
  { label: 'Ajánlatkérés', match: ['request_quote'] },
  { label: 'Kapcsolat és szolgáltatások', match: ['get_agency_contact_options'] },
  { label: 'Oldalkeresés', match: ['search_site'] },
  { label: 'Oldaltartalom olvasása', match: ['fetch_as_markdown'] },
];

/**
 * Képességek a megfigyelt (élő) toolnevekből. A leképezésben nem szereplő
 * toolnév nem kap kitalált címkét: az adatlap technikai része sorolja fel.
 */
export function capabilitiesFromTools(toolNames: readonly string[]): Capability[] {
  const seen = new Set(toolNames);
  const out: Capability[] = [];
  for (const { label, match } of MAP) {
    const tools = match.filter((m) => seen.has(m));
    if (tools.length > 0) out.push({ label, tools });
  }
  return out;
}

/** Van-e olyan megfigyelt tool, amit egyetlen címke sem fed le. */
export function unlabelledTools(toolNames: readonly string[]): string[] {
  const labelled = new Set(MAP.flatMap((m) => m.match));
  return toolNames.filter((n) => !labelled.has(n));
}
