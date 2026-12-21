// Test helpers of billing's server runtime.

// A suite sending through a real service client with no boot installs the
// catalogue that client checks against.
export { installServiceCatalogue } from "./catalogue";
