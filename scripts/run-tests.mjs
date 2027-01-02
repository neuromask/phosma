/**
 * In-process test entry point. Importing the node:test files runs them without
 * spawning worker processes, which also keeps the checks usable in restricted
 * terminals.
 */
import '../tests/physics.test.mjs';
import '../tests/campaign.test.mjs';
import '../tests/planet-features.test.mjs';
import '../tests/localization-state.test.mjs';
