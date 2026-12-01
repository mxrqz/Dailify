export const copy = {
  title: "Leve a Mewki com você",
  sub: "No celular ou no navegador, com a mesma conta. As versões para computador e iPhone estão a caminho.",
  bubble: "Me leva no bolso?",
  android: {
    name: "Android",
    desc: "Lembretes na hora certa e a Mew a um toque, direto do seu celular.",
    button: "Baixar APK",
    note: "Versão mais recente, direto do GitHub.",
    hint: "Na primeira instalação, o Android pede para permitir apps desta fonte. Toque em Configurações, ative “Permitir desta fonte” e volte para instalar.",
    play: "Google Play",
  },
  others: "Outras plataformas",
  open: "Abrir",
  soon: "Em breve",
  // {platform} = o nome da linha, para o leitor de tela não ouvir só "Em breve" cinco vezes
  soonLabel: "{platform}: em breve",
  platforms: {
    web: { name: "Web", desc: "No navegador, sem instalar nada." },
    ios: { name: "iOS", desc: "iPhone e iPad." },
    windows: { name: "Windows", desc: "App para computador." },
    macos: { name: "macOS", desc: "App para Mac." },
    linux: { name: "Linux", desc: "App para computador." },
  },
} as const;
