import type { OwnRow } from './look';

/**
 * Test cases alone: the eight colours of the globe that the app makes out of one
 * colour (its one-colour.ts), for sixteen colours that somebody may name, black
 * and white and the hard grey in the middle among them.
 */
export const OWN_ROWS = {
  coral: { light: true, globe: { sea: '#e66939', land: '#ffa07f', border: '#b2461a', coast: '#9e3400', rim: '#fff8f6', dot: '#7a2600', ground: '#ff7f50', ink: '#200601' } },
  mustard: { light: true, globe: { sea: '#c09000', land: '#e4bb63', border: '#906b00', coast: '#7b5b00', rim: '#fffaef', dot: '#604600', ground: '#d9a521', ink: '#170d00' } },
  sage: { light: true, globe: { sea: '#879973', land: '#b1c1a1', border: '#627251', coast: '#516041', rim: '#f7fcf2', dot: '#3a4b25', ground: '#9caf88', ink: '#0d1108' } },
  navy: { light: false, globe: { sea: '#202f54', land: '#3c4a69', border: '#5e6f94', coast: '#6f81a7', rim: '#8a9cc3', dot: '#8298c9', ground: '#1b2a4e', ink: '#f8faff' } },
  red: { light: false, globe: { sea: '#ad0027', land: '#c7444b', border: '#fe646a', coast: '#ff8a8a', rim: '#ffe0de', dot: '#ffbfbc', ground: '#c90d31', ink: '#fff8f8' } },
  violet: { light: false, globe: { sea: '#66448d', land: '#8065a1', border: '#a98ad1', coast: '#bc9de5', rim: '#eaddff', dot: '#dcc3ff', ground: '#7755a0', ink: '#fbf9ff' } },
  sky: { light: true, globe: { sea: '#68b2cc', land: '#9fd9ef', border: '#48889f', coast: '#35768d', rim: '#f3fcff', dot: '#005d75', ground: '#7ec8e3', ink: '#011219' } },
  olive: { light: true, globe: { sea: '#718540', land: '#99ab74', border: '#4d5e21', coast: '#3d4d0d', rim: '#f7fdeb', dot: '#2a3700', ground: '#7f944f', ink: '#0d1202' } },
  pink: { light: true, globe: { sea: '#df92ae', land: '#ffc3d7', border: '#b06e86', coast: '#9d5c74', rim: '#fff8fa', dot: '#883c5b', ground: '#f7a8c4', ink: '#1b0810' } },
  teal: { light: false, globe: { sea: '#00635c', land: '#3c7f78', border: '#5ca8a0', coast: '#6fbbb3', rim: '#a2f0e6', dot: '#80e2d8', ground: '#07736b', ink: '#ecfffc' } },
  brown: { light: false, globe: { sea: '#6f4e37', land: '#886c59', border: '#b3927b', coast: '#c6a48e', rim: '#eac7b0', dot: '#f0c5a8', ground: '#6f4e37', ink: '#fff9f5' } },
  grey: { light: true, globe: { sea: '#787d86', land: '#a0a4ac', border: '#54585f', coast: '#44484f', rim: '#f9fafd', dot: '#2e333b', ground: '#8a8f98', ink: '#0e0f12' } },
  black: { light: false, globe: { sea: '#0b0b0b', land: '#222222', border: '#424242', coast: '#525252', rim: '#484848', dot: '#6c6c6c', ground: '#000000', ink: '#fafafa' } },
  white: { light: true, globe: { sea: '#e8e8e8', land: '#ffffff', border: '#bebebe', coast: '#ababab', rim: '#fafafa', dot: '#838383', ground: '#ffffff', ink: '#0f0f0f' } },
  lemon: { light: true, globe: { sea: '#e8dc2d', land: '#ffffff', border: '#bcb200', coast: '#a89f00', rim: '#fefddb', dot: '#817a00', ground: '#fff44f', ink: '#121000' } },
  middle: { light: true, globe: { sea: '#7d7d7d', land: '#a4a4a4', border: '#585858', coast: '#484848', rim: '#fafafa', dot: '#333333', ground: '#8c8c8c', ink: '#0f0f0f' } },
} as const satisfies Record<string, { light: boolean; globe: OwnRow }>;
