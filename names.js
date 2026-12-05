// names.js – názvy scén a zdrojů v centrálním OBS.
// Tento soubor importuje setup-obs.js, stav-obs.js i režie (director/server.js).
// Ve stav-obs.js a v režii se scény řečníků navíc hledají podle vzoru SRC_<číslo>,
// takže při změně speakerScene je potřeba upravit i tento vzor.

export const NAMES = {
  infoScene: 'INFO',               // scéna s infografikou (záložní obraz při výpadku)
  barLayer: 'InfoBar_Layer',       // pomocná scéna s lištou, vložená do všech ostatních
  barText: 'InfoBar',              // textový zdroj lišty, režie mění jeho text
  barBackground: 'InfoBar_BG',     // poloprůhledný pruh pod textem
  speakerScene: id => `SRC_${id}`, // scéna řečníka, např. SRC_1
  speakerInput: id => `SRT_${id}`, // SRT zdroj řečníka, např. SRT_1
};

export const BASE_PORT = 10000;    // řečník N čeká na UDP portu 10000 + N
