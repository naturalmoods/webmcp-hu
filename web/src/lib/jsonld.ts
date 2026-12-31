// Strukturált adat (JSON-LD). A `<` kódolása miatt a katalógus
// szövege nem tudja lezárni a <script> elemet.
const ld = (type: string, data: object) =>
  JSON.stringify({ '@context': 'https://schema.org', '@type': type, ...data }).replace(/</g, '\\u003c');

export const websiteLd = (name: string, url: string) => ld('WebSite', { name, url });

export const breadcrumbLd = (home: string, name: string, url: string) =>
  ld('BreadcrumbList', {
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Katalógus', item: home },
      { '@type': 'ListItem', position: 2, name, item: url },
    ],
  });
