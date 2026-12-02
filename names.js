// names.js – názvy scén a zdrojů v centrálním OBS.
// Na tyhle názvy se odkazuje backend (Ondra). Když se tady něco změní,
// musí se to změnit i v backendu.

export const NAMES = {
  infoScene: 'INFO',               // scéna s infografikou (záložní obraz při výpadku)
  barLayer: 'InfoBar_Layer',       // pomocná scéna s lištou, vložená do všech ostatních
  barText: 'InfoBar',              // textový zdroj lišty – backend mění jeho text
  barBackground: 'InfoBar_BG',     // poloprůhledný pruh pod textem
  speakerScene: id => `SRC_${id}`, // scéna řečníka, např. SRC_1
  speakerInput: id => `SRT_${id}`, // SRT zdroj řečníka, např. SRT_1
};

export const BASE_PORT = 10000;    // řečník N čeká na UDP portu 10000 + N
