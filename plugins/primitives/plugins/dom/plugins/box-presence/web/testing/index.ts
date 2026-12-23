// The declaration a host with no layout engine (the jsdom test setup) makes at
// its entry, so `generatesBox` answers from computed display and after-layout
// reads run at once.
export { declareNoLayoutEngine } from "../internal/layout-engine";
