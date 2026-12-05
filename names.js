// sdílené názvy scén a zdrojů v OBS

export const NAMES = {
  infoScene: 'INFO',
  barLayer: 'InfoBar_Layer',
  barText: 'InfoBar',
  barBackground: 'InfoBar_BG',
  speakerScene: id => `SRC_${id}`,
  speakerInput: id => `SRT_${id}`,
};

// řečníci dostávají UDP porty 10001, 10002, ...
export const BASE_PORT = 10000;
