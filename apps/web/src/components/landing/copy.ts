// Page metadata of the public pages: the <title> each page sets, and the head tags that
// `scripts/prerender.tsx` writes into its static HTML (seo.ts).
export const copy = {
  home: {
    title: "Mewki — agenda com IA que entende do seu jeito",
    description:
      "Fale ou escreva do seu jeito e a Mewki anota, coloca na agenda e te lembra na hora certa. Tarefas, recorrência e agenda grátis, no navegador e no Android.",
  },
  download: {
    title: "Baixar a Mewki — Android, Web e mais",
    description:
      "Baixe a Mewki para Android ou abra no navegador, sem instalar nada. iOS, Windows, macOS e Linux chegam em breve.",
  },
} as const;
